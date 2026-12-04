package com.neerbeku.team;

import android.app.Application;
import android.util.Log;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The public CI output is unconfigured; the private signed release adds its client config. */
public final class DispatchApplication extends Application {
    @Override public void onCreate() {
        super.onCreate();
        if (!FirebaseApp.getApps(this).isEmpty()) return;
        try (InputStream input = getAssets().open("dispatch-firebase-client.json");
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[2048];
            int len;
            while ((len = input.read(buffer)) != -1) {
                bytes.write(buffer, 0, len);
                if (bytes.size() > 32768) throw new IOException("Unexpected Firebase configuration size");
            }
            JSONObject config = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
            JSONObject project = config.getJSONObject("project_info");
            JSONArray clients = config.getJSONArray("client");
            for (int i = 0; i < clients.length(); ++i) {
                JSONObject client = clients.getJSONObject(i);
                JSONObject info = client.getJSONObject("client_info");
                if (!getPackageName().equals(info.getJSONObject("android_client_info").getString("package_name"))) continue;
                FirebaseOptions options = new FirebaseOptions.Builder()
                    .setApplicationId(info.getString("mobilesdk_app_id"))
                    .setApiKey(client.getJSONArray("api_key").getJSONObject(0).getString("current_key"))
                    .setProjectId(project.getString("project_id"))
                    .setGcmSenderId(project.getString("project_number")).build();
                FirebaseApp.initializeApp(this, options);
                return;
            }
        } catch (IOException | JSONException | IllegalArgumentException unavailable) {
            // Do not leak app configuration or prevent Dispatch from opening.
            Log.w("NeerBeku", "Firebase app configuration is unavailable");
        }
    }
}
