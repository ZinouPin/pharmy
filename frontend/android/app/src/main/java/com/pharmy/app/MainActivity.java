package com.pharmy.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

/**
 * Pharmy native shell (Capacitor).
 *
 * Creates the {@code pharmy_alerts} notification channel with the bundled
 * {@code res/raw/pharmy_notification.mp3} as its sound. Standard Web Push
 * cannot play a site-provided sound while backgrounded, so background
 * delivery goes FCM → this channel → OS plays the bundled mp3.
 *
 * CHANNEL_ID must match the backend's ANDROID_CHANNEL_ID
 * (backend/app/core/native_push.py) — the server names the channel in
 * every FCM payload. Changing either side without the other silently
 * falls back to the OS default sound.
 *
 * NOTE: a channel's sound is fixed at creation; if the user changes it in
 * Android Settings, the OS keeps the user's choice (correct behavior).
 * Deleting + recreating the channel is the only way to change the default.
 */
public class MainActivity extends BridgeActivity {
    public static final String CHANNEL_ID = "pharmy_alerts";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createNotificationChannel();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        Uri sound = Uri.parse(
                ContentResolver.SCHEME_ANDROID_RESOURCE
                        + "://" + getPackageName()
                        + "/" + R.raw.pharmy_notification);
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .build();
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Pharmy alerts",
                NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Medication request and pharmacy response alerts");
        channel.setSound(sound, attrs);
        channel.enableVibration(true);
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(channel);
        }
    }
}
