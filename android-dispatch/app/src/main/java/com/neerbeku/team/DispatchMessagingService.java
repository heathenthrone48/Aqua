package com.neerbeku.team;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class DispatchMessagingService extends FirebaseMessagingService {
    private static final String CHANNEL = "neerbeku_orders";

    @Override public void onNewToken(String token) {
        getSharedPreferences("native_alerts", MODE_PRIVATE).edit().putString("device_token", token).apply();
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        String kind = message.getData().get("kind");
        boolean test = "dispatch_test".equals(kind);
        if (!test && !"dispatch_order".equals(kind)) return;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled())) return;
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "NeerBeku order alerts", NotificationManager.IMPORTANCE_HIGH));
        }
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, DispatchLauncher.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH);
        String title = test ? "NeerBeku test alert" : "New NeerBeku order";
        String body = test ? "Native Android notifications are working." : "Open Dispatch to view the order.";
        Notification notification = builder.setSmallIcon(android.R.drawable.stat_notify_more)
            .setContentTitle(title).setContentText(body).setContentIntent(open)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build();
        String id = message.getMessageId();
        manager.notify(id == null ? kind : id, 1, notification);
    }
}
