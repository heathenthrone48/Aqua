# Native NeerBeku Dispatch alerts

The upgraded APK still opens the existing Dispatch UI. The Android package itself owns the notification permission and channel, and Firebase Cloud Messaging delivers directly to its native service. It does not need Chrome's notification permission.

Release checklist:
1. Register Android package `com.neerbeku.team.dispatch.googlebeta` in the intended Firebase project. Put its `google-services.json` in `android-dispatch/app/` for the release build. Do not put a server credential in the APK or repository.
2. Apply D1 migration 0009 and configure the Worker secret `DISPATCH_FIREBASE_SERVICE_ACCOUNT` from the same Firebase project. The service identity needs permission to send FCM messages. This release removes the Chrome notification controls and stops web-push delivery. The earlier web push secret and table are unused; the migration does not drop existing data.
3. Build and sign 0.19 with the existing release key so it upgrades 0.18. A build without Firebase config can launch Dispatch, but is not a native-alert release.
4. On a Galaxy with Google Play services, install the signed upgrade, open it, allow Android notifications for **NeerBeku Dispatch**, and sign in. In a QA build, open Dispatch with `?androidPushTest=1` from the native launcher (`adb shell am start -n com.neerbeku.team.dispatch.googlebeta/com.neerbeku.team.DispatchLauncher --ez androidPushTest true`) and use **Send Android test alert** to validate app-branded delivery without placing an order or contacting Telegram. Also test a real order from an isolated checkout with Telegram disabled. Android force-stop is different from swiping away the app and can block delivery.
