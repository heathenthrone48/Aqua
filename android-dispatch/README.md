# NeerBeku Dispatch for Android

Open this directory in Android Studio with JDK 17 and Android SDK 35. Build and sign with the certificate registered in the production site's Digital Asset Links file to install as an update to Dispatch 0.16 and open Dispatch full-screen.

The launcher opens the hosted Dispatch route in the default browser's Trusted Web Activity when supported and verified. Other browsers can open the same URL with browser controls. With no browser handler, the bundled native queue remains available. The hosted route uses the browser's Google session, so staff may need to sign in once when switching from a native session.

Deploy routine screen changes with the website. A fresh launch loads the current deployed page. The hosted queue refreshes orders when it becomes visible and periodically while open. Android push notifications while the app is closed require a separate implementation.

### Dispatch grouped queue rollout

Apply `migrations/0010_dispatch_decline_reason.sql` once to the target D1 database
before testing the new decline sheet. Existing individual decisions remain
compatible. For local checks, run `node tests/dispatch-shift.workerd.mjs` after
installing repository dependencies. This is a hosted redesign; it does not
require a new Android APK.

For the Packing screen, also apply `migrations/0011_dispatch_packing.sql`
after 0010 and before merging. Packing checks are shared between staff, and
the app moves a group to Out only once every line across its orders is packed.
After acceptance, Undo is offered for 30 seconds and the server protects orders
that have already started packing or advanced. This update is hosted.


## Build the side-by-side Android release

The regular build keeps its existing app ID and launcher name. Build **NeerBeku Dispatch Next** from this directory with JDK 17, Android SDK 35 and Gradle 8.9:

```sh
gradle --no-daemon :app:assembleRelease -PdispatchSideBySide=true
```

1. Register `com.neerbeku.team.dispatch.nativepush.next` as a new Android app in the existing NeerBeku Dispatch Firebase project. Use a `google-services.json` containing the new registration at `app/google-services.json` before building. Keep the existing Firebase registrations and backend credentials in place.
2. Align the unsigned release APK with Android SDK Build Tools and sign it with your dedicated release keystore using `apksigner`. Back up that keystore, alias and passwords in storage you control. Reuse the same key and increment the version code for future Next releases.
3. Verify the signed APK with `apksigner verify --print-certs`. For verified Custom Tabs, add an entry for the new app ID and its signing certificate SHA-256 to `.well-known/assetlinks.json`, preserving the existing entries.
4. Install Next on one phone alongside the existing app. Sign into both, confirm that both show the same dispatch queue and verify native notifications on each before distributing Next. With notifications enabled in both apps, the same phone can receive two alerts for one order. Both apps act on the same live order, so only process it once.
