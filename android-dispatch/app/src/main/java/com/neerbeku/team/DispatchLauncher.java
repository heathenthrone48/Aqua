package com.neerbeku.team;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.RemoteException;
import java.util.regex.Pattern;
import android.support.customtabs.ICustomTabsCallback;
import android.support.customtabs.ICustomTabsService;

public final class DispatchLauncher extends Activity {
    private static final Uri DISPATCH = Uri.parse("https://neerbeku.com/dispatch");
    private static final String TABS_SERVICE = "android.support.customtabs.action.CustomTabsService";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private static final int ALERT_PERMISSION = 110;
    private static final Pattern ORDER_REFERENCE = Pattern.compile("[A-Za-z0-9_-]{3,80}");
    private String orderReference;

    static boolean validOrderReference(String value) {
        return value != null && ORDER_REFERENCE.matcher(value).matches();
    }

    private Uri dispatchUri = DISPATCH;
    private Uri entryUri = DISPATCH;
    private boolean browserStarted;
    private boolean bound;
    private boolean launched;
    private final Runnable timeout = () -> openDispatch(null);
    private final ICustomTabsCallback callback = new ICustomTabsCallback.Stub() {
        public void onNavigationEvent(int event, Bundle extras) {}
        public void extraCallback(String name, Bundle extras) {}
        public Bundle extraCallbackWithResult(String name, Bundle extras) { return null; }
        public void onMessageChannelReady(Bundle extras) {}
        public void onPostMessage(String message, Bundle extras) {}
        public void onRelationshipValidationResult(int relation, Uri origin, boolean result, Bundle extras) {}
        public void onActivityResized(int height, int width, Bundle extras) {}
        public void onWarmupCompleted(Bundle extras) {}
        public void onActivityLayout(int left, int top, int right, int bottom, int state, Bundle extras) {}
        public void onMinimized(Bundle extras) {}
        public void onUnminimized(Bundle extras) {}
    };
    private final ServiceConnection tabs = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            ICustomTabsService service = ICustomTabsService.Stub.asInterface(binder);
            try {
                if (service != null && service.newSession(callback)) {
                    openDispatch(name.getPackageName());
                    return;
                }
            } catch (RemoteException unavailable) {
                // A regular browser can still open the authenticated site.
            }
            openDispatch(null);
        }
        @Override public void onServiceDisconnected(ComponentName name) { openDispatch(null); }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri data = getIntent().getData();
        if (data != null && "neerbeku-dispatch".equals(data.getScheme()) && "order".equals(data.getHost())
                && data.getPathSegments().size() == 1 && validOrderReference(data.getLastPathSegment())) {
            orderReference = data.getLastPathSegment();
        }
        dispatchUri = withDispatchHints(null);
        if (getIntent().getBooleanExtra("androidPushTest", false)) {
            entryUri = DISPATCH.buildUpon().appendQueryParameter("androidPushTest", "1").build();
            dispatchUri = withDispatchHints(null);
        }
        if (FirebaseApp.getApps(this).isEmpty()) {
            startBrowser();
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (!getPreferences(MODE_PRIVATE).getBoolean("asked_alerts", false)) {
                getPreferences(MODE_PRIVATE).edit().putBoolean("asked_alerts", true).apply();
                requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, ALERT_PERMISSION);
                return;
            }
        }
        prepareNativeDispatch();
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == ALERT_PERMISSION) prepareNativeDispatch();
    }

    private Uri withDispatchHints(String token) {
        String fragment = orderReference == null ? "" : "order=" + Uri.encode(orderReference);
        if (token != null) fragment += (fragment.isEmpty() ? "" : "&") + "native-alerts=" + Uri.encode(token);
        return entryUri.buildUpon().encodedFragment(fragment.isEmpty() ? null : fragment).build();
    }

    private boolean alertsEnabled() {
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = manager.getNotificationChannel(DispatchMessagingService.CHANNEL);
            if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        }
        return true;
    }

    private void prepareNativeDispatch() {
        if (!alertsEnabled()) {
            dispatchUri = withDispatchHints("off");
            startBrowser();
            return;
        }
        String prior = getSharedPreferences("native_alerts", MODE_PRIVATE).getString("device_token", null);
        dispatchUri = withDispatchHints(prior == null ? "retry" : prior);
        handler.postDelayed(this::startBrowser, 3000);
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this, task -> {
            if (task.isSuccessful() && task.getResult() != null) {
                String token = task.getResult();
                getSharedPreferences("native_alerts", MODE_PRIVATE).edit().putString("device_token", token).apply();
                if (!browserStarted && !isDestroyed() && !isFinishing()) {
                    dispatchUri = withDispatchHints(token);
                }
            }
            startBrowser();
        });
    }

    private void startBrowser() {
        if (browserStarted || isDestroyed() || isFinishing()) return;
        browserStarted = true;
        Intent browser = new Intent(Intent.ACTION_VIEW, dispatchUri);
        android.content.pm.ResolveInfo preferred = getPackageManager().resolveActivity(browser,
            android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        Intent service = new Intent(TABS_SERVICE);
        if (preferred != null && getPackageManager().resolveService(
                service.setPackage(preferred.activityInfo.packageName), 0) != null) {
            bound = bindService(service, tabs, BIND_AUTO_CREATE);
        }
        if (bound) handler.postDelayed(timeout, 1500);
        else openDispatch(null);
    }

    private void openDispatch(String browserPackage) {
        if (launched || isFinishing() || isDestroyed()) return;
        launched = true;
        handler.removeCallbacks(timeout);
        Intent browser = new Intent(Intent.ACTION_VIEW, dispatchUri);
        try {
            if (browserPackage != null) {
                Bundle session = new Bundle();
                session.putBinder("android.support.customtabs.extra.SESSION", callback.asBinder());
                browser.setPackage(browserPackage).putExtras(session)
                    .putExtra("android.support.customtabs.extra.LAUNCH_AS_TRUSTED_WEB_ACTIVITY", true);
            }
            startActivity(browser);
        } catch (ActivityNotFoundException unavailable) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, dispatchUri));
            } catch (ActivityNotFoundException noBrowser) {
                startActivity(new Intent(this, OrdersActivity.class));
            }
        }
        finish();
    }

    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (bound) unbindService(tabs);
        super.onDestroy();
    }
}
