package com.neerbeku.team;

import android.app.Activity;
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
import android.support.customtabs.ICustomTabsCallback;
import android.support.customtabs.ICustomTabsService;

public final class DispatchLauncher extends Activity {
    private static final Uri DISPATCH = Uri.parse("https://neerbeku.com/dispatch");
    private static final String TABS_SERVICE = "android.support.customtabs.action.CustomTabsService";
    private final Handler handler = new Handler(Looper.getMainLooper());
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
        Intent browser = new Intent(Intent.ACTION_VIEW, DISPATCH);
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
        Intent browser = new Intent(Intent.ACTION_VIEW, DISPATCH);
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
                startActivity(new Intent(Intent.ACTION_VIEW, DISPATCH));
            } catch (ActivityNotFoundException noBrowser) {
                startActivity(new Intent(this, OrdersActivity.class));
            }
        }
        finish();
    }

    @Override protected void onDestroy() {
        handler.removeCallbacks(timeout);
        if (bound) unbindService(tabs);
        super.onDestroy();
    }
}
