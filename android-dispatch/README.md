# NeerBeku Dispatch Beta

Open this directory in Android Studio with Android SDK 35 and JDK 17. The application ID is `com.neerbeku.team.dispatch.beta`. To update an existing installation in place, sign the APK with the same certificate as the installed build.

In the Google Cloud project that owns the NeerBeku web OAuth client, register an Android OAuth client with that application ID and the SHA-1 fingerprint of the certificate used to sign the APK. Register debug and release certificates separately if you use both. The app requests an ID token for the existing NeerBeku web OAuth client, then verifies staff access through the production Worker.

Choose **Sign in with Google** in the app and select an approved staff account. Confirm the live queue loads, reopening the app restores the session, and signing out returns to the connection screen. Try an unapproved account and confirm it cannot load the queue. Decisions made in this connection are stored locally. **Staff staging service** continues to use the separate Worker and individual access codes.
