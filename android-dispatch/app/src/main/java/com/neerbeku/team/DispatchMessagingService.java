package com.neerbeku.team;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.net.Uri;
import java.util.Map;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class DispatchMessagingService extends FirebaseMessagingService {
    static final String CHANNEL = "neerbeku_orders";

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
        Map<String, String> data = message.getData();
        String ref = line(data, "order_ref", 80);
        Intent target = new Intent(this, DispatchLauncher.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!test && DispatchLauncher.validOrderReference(data.get("order_ref"))) {
            target.setData(Uri.parse("neerbeku-dispatch://order").buildUpon().appendPath(ref).build());
        }
        // Intent data is part of PendingIntent identity: two tray alerts must
        // open their own orders, even if they arrive in quick succession.
        PendingIntent open = PendingIntent.getActivity(this, 0, target,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String genericTitle = test ? "NeerBeku test alert" : "New NeerBeku order";
        String genericBody = test ? "Native Android notifications are working." : "Open Dispatch to view the order.";
        Notification publicAlert = newBuilder()
                .setContentTitle(genericTitle).setContentText(genericBody)
                .setVisibility(Notification.VISIBILITY_PUBLIC).build();
        Notification.Builder builder = newBuilder()
                .setContentTitle(genericTitle).setContentText(genericBody)
                .setContentIntent(open).setPublicVersion(publicAlert)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true);

        String items = line(data, "order_items", 200);
        String total = line(data, "order_total", 24);
        String window = line(data, "delivery_window", 72);
        boolean sample = test || ref.startsWith("NB-TEST-");
        if (!ref.isEmpty() && !items.isEmpty() && !total.isEmpty()) {
            String title = (sample ? "TEST order" : "New order") + " · " + total;
            String detail = items + "\nOrder " + ref;
            if (!window.isEmpty()) detail += "\nDelivery: " + window;
            builder.setContentTitle(title).setContentText(items)
                    .setStyle(new Notification.BigTextStyle().bigText(detail));
        }
        Notification notification = builder.build();
        String id = message.getMessageId();
        manager.notify(id == null ? kind : id, 1, notification);
    }

    private Notification.Builder newBuilder() {
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH);
        return builder.setSmallIcon(android.R.drawable.stat_notify_more);
    }

    private static String line(Map<String, String> data, String key, int maxLength) {
        String value = data.get(key);
        if (value == null) return "";
        String clean = value.replaceAll("[\\p{Cntrl}\\p{Cf}]", " ").trim();
        return clean.length() <= maxLength ? clean : clean.substring(0, maxLength);
    }

}
