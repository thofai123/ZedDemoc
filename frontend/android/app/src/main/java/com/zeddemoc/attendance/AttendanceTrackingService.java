package com.zeddemoc.attendance;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.net.NetworkInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AttendanceTrackingService extends Service {
    public static final String ACTION_START = "com.zeddemoc.attendance.action.START_TRACKING";
    public static final String ACTION_STOP = "com.zeddemoc.attendance.action.STOP_TRACKING";
    public static final String EXTRA_RECORD_ID = "recordId";
    public static final String EXTRA_SESSION_TOKEN = "sessionToken";
    public static final String EXTRA_API_BASE_URL = "apiBaseUrl";
    public static final String EXTRA_CHECK_IN_TIME = "checkInTime";
    public static final String EXTRA_EXPIRES_AT = "expiresAt";
    public static final String EXTRA_STUDENT_NAME = "studentName";

    public static final String PREFERENCES_NAME = "zedclass_attendance_tracking";
    public static final String KEY_ACTIVE = "active";
    public static final String KEY_RECORD_ID = "recordId";
    public static final String KEY_SESSION_TOKEN = "sessionToken";
    public static final String KEY_API_BASE_URL = "apiBaseUrl";
    public static final String KEY_CHECK_IN_MS = "checkInMs";
    public static final String KEY_EXPIRES_MS = "expiresMs";
    public static final String KEY_ANCHOR_ELAPSED_MS = "anchorElapsedMs";
    public static final String KEY_LAST_CAPTURE_MS = "lastCaptureMs";
    public static final String KEY_STUDENT_NAME = "studentName";
    public static final String KEY_PENDING_PINGS = "pendingPings";
    public static final String KEY_LATEST_RESULT = "latestResult";
    private static final String KEY_LAST_ERROR = "lastError";

    private static final int NOTIFICATION_ID = 7412;
    private static final String CHANNEL_ID = "zedclass_attendance_tracking";
    private static final long LOCATION_INTERVAL_MS = 60_000L;
    private static final long MINUTE_MS = 60_000L;
    private static final int MAX_QUEUED_PINGS = 500;

    private SharedPreferences preferences;
    private LocationManager locationManager;
    private ConnectivityManager connectivityManager;
    private ExecutorService worker;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private LocationListener locationListener;
    private ConnectivityManager.NetworkCallback networkCallback;
    private BroadcastReceiver legacyNetworkReceiver;
    private boolean legacyReceiverRegistered = false;

    private final Runnable expiryCheck = new Runnable() {
        @Override
        public void run() {
            if (!preferences.getBoolean(KEY_ACTIVE, false)) return;
            long currentTime = estimatedServerTime(SystemClock.elapsedRealtime());
            long expiresAt = preferences.getLong(KEY_EXPIRES_MS, 0L);
            if (expiresAt > 0 && currentTime >= expiresAt) {
                worker.execute(() -> {
                    flushQueue();
                    stopSelf();
                });
                return;
            }
            mainHandler.postDelayed(this, 10_000L);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        preferences = getSharedPreferences(PREFERENCES_NAME, MODE_PRIVATE);
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        connectivityManager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        worker = Executors.newSingleThreadExecutor();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }

        if (intent != null && intent.hasExtra(EXTRA_RECORD_ID)) {
            configureSession(intent);
        }
        if (preferences.getString(KEY_RECORD_ID, null) == null || preferences.getString(KEY_API_BASE_URL, null) == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, 0);
            }
        } catch (SecurityException ex) {
            preferences.edit().putBoolean(KEY_ACTIVE, false).putString(KEY_LAST_ERROR, "Location or notification permission was revoked.").apply();
            stopSelf();
            return START_NOT_STICKY;
        }

        preferences.edit().putBoolean(KEY_ACTIVE, true).remove(KEY_LAST_ERROR).apply();
        registerNetworkObserver();
        startLocationUpdates();
        mainHandler.removeCallbacks(expiryCheck);
        mainHandler.post(expiryCheck);
        worker.execute(this::flushQueue);
        return START_STICKY;
    }

    private void configureSession(Intent intent) {
        String recordId = intent.getStringExtra(EXTRA_RECORD_ID);
        String oldRecordId = preferences.getString(KEY_RECORD_ID, null);
        if (recordId == null) return;

        SharedPreferences.Editor editor = preferences.edit();
        if (!recordId.equals(oldRecordId)) {
            long checkInMs = parseIsoTime(intent.getStringExtra(EXTRA_CHECK_IN_TIME));
            editor.putLong(KEY_CHECK_IN_MS, checkInMs)
                .putLong(KEY_ANCHOR_ELAPSED_MS, SystemClock.elapsedRealtime())
                .putLong(KEY_LAST_CAPTURE_MS, checkInMs)
                .remove(KEY_LATEST_RESULT);
        } else {
            long savedAnchor = preferences.getLong(KEY_ANCHOR_ELAPSED_MS, 0L);
            if (savedAnchor == 0L) editor.putLong(KEY_ANCHOR_ELAPSED_MS, SystemClock.elapsedRealtime());
        }
        editor.putString(KEY_RECORD_ID, recordId)
            .putString(KEY_SESSION_TOKEN, intent.getStringExtra(EXTRA_SESSION_TOKEN))
            .putString(KEY_API_BASE_URL, intent.getStringExtra(EXTRA_API_BASE_URL))
            .putLong(KEY_EXPIRES_MS, parseIsoTime(intent.getStringExtra(EXTRA_EXPIRES_AT)))
            .putString(KEY_STUDENT_NAME, intent.getStringExtra(EXTRA_STUDENT_NAME))
            .putBoolean(KEY_ACTIVE, true)
            .apply();

        long anchorElapsed = preferences.getLong(KEY_ANCHOR_ELAPSED_MS, 0L);
        if (anchorElapsed > SystemClock.elapsedRealtime()) {
            long lastCapture = preferences.getLong(KEY_LAST_CAPTURE_MS, preferences.getLong(KEY_CHECK_IN_MS, 0L));
            preferences.edit()
                .putLong(KEY_CHECK_IN_MS, Math.max(lastCapture, preferences.getLong(KEY_CHECK_IN_MS, 0L)))
                .putLong(KEY_ANCHOR_ELAPSED_MS, SystemClock.elapsedRealtime())
                .apply();
        }
    }

    private long parseIsoTime(String value) {
        if (value == null) return 0L;
        String[] patterns = {"yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'"};
        for (String pattern : patterns) {
            try {
                SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.US);
                format.setTimeZone(TimeZone.getTimeZone("UTC"));
                Date parsed = format.parse(value);
                if (parsed != null) return parsed.getTime();
            } catch (ParseException ignored) {
                // Try the timestamp format without milliseconds.
            }
        }
        return 0L;
    }

    private long estimatedServerTime(long elapsedRealtimeMs) {
        long checkInMs = preferences.getLong(KEY_CHECK_IN_MS, 0L);
        long anchorElapsedMs = preferences.getLong(KEY_ANCHOR_ELAPSED_MS, elapsedRealtimeMs);
        return checkInMs + Math.max(0L, elapsedRealtimeMs - anchorElapsedMs);
    }

    private void startLocationUpdates() {
        if (locationListener != null) {
            try { locationManager.removeUpdates(locationListener); } catch (SecurityException ignored) {}
            locationListener = null;
        }
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.ACCESS_FINE_LOCATION)
            != PackageManager.PERMISSION_GRANTED) {
            preferences.edit().putString(KEY_LAST_ERROR, "Precise location permission is required.").apply();
            stopSelf();
            return;
        }
        if (!locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            preferences.edit().putString(KEY_LAST_ERROR, "Turn on device location to continue attendance checks.").apply();
            updateNotification();
        } else {
            preferences.edit().remove(KEY_LAST_ERROR).apply();
        }

        locationListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (location == null || !preferences.getBoolean(KEY_ACTIVE, false)) return;
                double latitude = location.getLatitude();
                double longitude = location.getLongitude();
                long captureMs = estimatedServerTime(SystemClock.elapsedRealtime());
                long previousCapture = preferences.getLong(KEY_LAST_CAPTURE_MS, 0L);
                captureMs = Math.max(captureMs, previousCapture + 1L);
                final long capturedAt = captureMs;
                preferences.edit().putLong(KEY_LAST_CAPTURE_MS, capturedAt).apply();
                String pingType = getPingType(capturedAt);
                worker.execute(() -> recordAndUpload(latitude, longitude, capturedAt, pingType));
            }

            @Override public void onProviderEnabled(String provider) { preferences.edit().remove(KEY_LAST_ERROR).apply(); updateNotification(); }
            @Override public void onProviderDisabled(String provider) { preferences.edit().putString(KEY_LAST_ERROR, "Turn on device location to continue attendance checks.").apply(); updateNotification(); }
            @Override public void onStatusChanged(String provider, int status, android.os.Bundle extras) {}
        };

        try {
            locationManager.requestLocationUpdates(
                LocationManager.GPS_PROVIDER,
                LOCATION_INTERVAL_MS,
                0f,
                locationListener,
                Looper.getMainLooper()
            );
        } catch (SecurityException ex) {
            preferences.edit().putString(KEY_LAST_ERROR, "Location permission was revoked.").apply();
            updateNotification();
            stopSelf();
        } catch (IllegalArgumentException ex) {
            preferences.edit().putString(KEY_LAST_ERROR, "GPS provider is unavailable on this device.").apply();
            updateNotification();
        }
    }

    private String getPingType(long capturedAt) {
        long checkIn = preferences.getLong(KEY_CHECK_IN_MS, capturedAt);
        long expiry = preferences.getLong(KEY_EXPIRES_MS, capturedAt + 120L * MINUTE_MS);
        long elapsed = Math.max(0L, capturedAt - checkIn);
        if (elapsed <= 15L * MINUTE_MS) return "FIRST_15M";
        if (expiry - capturedAt <= 15L * MINUTE_MS) return "LAST_15M";
        if (elapsed % (13L * MINUTE_MS) < LOCATION_INTERVAL_MS) return "INTERVAL_13M";
        return "CONTINUOUS_WATCH";
    }

    private void recordAndUpload(double latitude, double longitude, long capturedAt, String pingType) {
        try {
            JSONArray queue = readQueue();
            if (queue.length() >= MAX_QUEUED_PINGS) {
                preferences.edit().putString(KEY_LAST_ERROR, "Offline location queue is full; reconnect to sync attendance.").apply();
                updateNotification();
                return;
            }
            JSONObject sample = new JSONObject();
            sample.put("lat", latitude);
            sample.put("lng", longitude);
            sample.put("pingType", pingType);
            sample.put("capturedAt", capturedAt);
            sample.put("recordId", preferences.getString(KEY_RECORD_ID, ""));
            queue.put(sample);
            saveQueue(queue);

            if (queue.length() == 1 && hasNetwork()) {
                JSONObject livePing = new JSONObject(sample.toString());
                livePing.remove("capturedAt");
                livePing.remove("recordId");
                JSONObject result = postJson("/students/ping", livePing);
                saveQueue(new JSONArray());
                saveLatestResult(result);
                stopIfSessionFinished(result);
                return;
            }
            flushQueue();
        } catch (Exception ex) {
            preferences.edit().putString(KEY_LAST_ERROR, ex.getMessage() == null ? "Location sync failed." : ex.getMessage()).apply();
            updateNotification();
        }
    }

    private void flushQueue() {
        if (!hasNetwork()) return;
        JSONArray queue = readQueue();
        if (queue.length() == 0) return;
        String currentRecordId = preferences.getString(KEY_RECORD_ID, "");
        JSONObject first = queue.optJSONObject(0);
        String batchRecordId = first == null ? currentRecordId : first.optString("recordId", currentRecordId);
        JSONArray batch = new JSONArray();
        JSONArray remaining = new JSONArray();
        try {
            for (int index = 0; index < queue.length(); index++) {
                JSONObject queuedSample = queue.optJSONObject(index);
                if (queuedSample == null) continue;
                String sampleRecordId = queuedSample.optString("recordId", currentRecordId);
                if (batchRecordId.equals(sampleRecordId)) {
                    JSONObject ping = new JSONObject(queuedSample.toString());
                    ping.remove("recordId");
                    batch.put(ping);
                } else {
                    remaining.put(queuedSample);
                }
            }
            if (batch.length() == 0) return;
            JSONObject payload = new JSONObject();
            payload.put("recordId", batchRecordId);
            payload.put("pings", batch);
            JSONObject result = postJson("/students/sync-pings", payload);
            saveQueue(remaining);
            JSONObject latest = result.optJSONObject("latest");
            if (latest != null && batchRecordId.equals(currentRecordId)) {
                saveLatestResult(latest);
                stopIfSessionFinished(latest);
            } else {
                updateNotification();
            }
            if (remaining.length() > 0) worker.execute(this::flushQueue);
        } catch (Exception ex) {
            preferences.edit().putString(KEY_LAST_ERROR, ex.getMessage() == null ? "Offline samples are waiting to sync." : ex.getMessage()).apply();
            updateNotification();
        }
    }

    private JSONObject postJson(String path, JSONObject payload) throws IOException, JSONException {
        String baseUrl = preferences.getString(KEY_API_BASE_URL, "");
        URL url = new URL(baseUrl + path);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(8_000);
        connection.setReadTimeout(8_000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream output = connection.getOutputStream()) {
            output.write(body);
        }
        int status = connection.getResponseCode();
        InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        String responseBody = readStream(stream);
        connection.disconnect();
        if (status < 200 || status >= 300) throw new IOException("Attendance sync returned HTTP " + status + ".");
        return new JSONObject(responseBody);
    }

    private String readStream(InputStream stream) throws IOException {
        if (stream == null) return "{}";
        StringBuilder result = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) result.append(line);
        }
        return result.toString();
    }

    private JSONArray readQueue() {
        try {
            return new JSONArray(preferences.getString(KEY_PENDING_PINGS, "[]"));
        } catch (JSONException ignored) {
            return new JSONArray();
        }
    }

    private void saveQueue(JSONArray queue) {
        preferences.edit().putString(KEY_PENDING_PINGS, queue.toString()).apply();
        updateNotification();
    }

    private void saveLatestResult(JSONObject result) {
        preferences.edit().putString(KEY_LATEST_RESULT, result.toString()).remove(KEY_LAST_ERROR).apply();
        updateNotification();
    }

    private void stopIfSessionFinished(JSONObject result) {
        String status = result.optString("status", "ATTENDING");
        boolean sessionActive = result.optBoolean("sessionActive", true);
        if ("ATTENDED".equals(status) || "ABSENT".equals(status) || !sessionActive) {
            stopSelf();
        }
    }

    private boolean hasNetwork() {
        if (connectivityManager == null) return false;
        try {
            NetworkInfo info = connectivityManager.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private void registerNetworkObserver() {
        if (connectivityManager == null || networkCallback != null || legacyReceiverRegistered) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    worker.execute(AttendanceTrackingService.this::flushQueue);
                }
            };
            try {
                connectivityManager.registerDefaultNetworkCallback(networkCallback);
            } catch (RuntimeException ex) {
                networkCallback = null;
            }
        } else {
            legacyNetworkReceiver = new BroadcastReceiver() {
                @Override public void onReceive(Context context, Intent intent) {
                    if (hasNetwork()) worker.execute(AttendanceTrackingService.this::flushQueue);
                }
            };
            registerReceiver(legacyNetworkReceiver, new IntentFilter(ConnectivityManager.CONNECTIVITY_ACTION));
            legacyReceiverRegistered = true;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Attendance tracking",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Shows when ZEDCLASS is verifying class attendance in the background.");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification() {
        Intent openApp = new Intent(this, MainActivity.class);
        openApp.setAction(Intent.ACTION_VIEW);
        String token = preferences.getString(KEY_SESSION_TOKEN, "");
        openApp.setData(Uri.parse("zedclass://session?token=" + Uri.encode(token)));
        openApp.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentIntent = PendingIntent.getActivity(this, 7412, openApp, pendingFlags);

        int pendingCount = readQueue().length();
        String error = preferences.getString(KEY_LAST_ERROR, null);
        String status = error != null ? error : (pendingCount > 0
            ? pendingCount + " location checks waiting to sync when you are online."
            : "Location checks are running for your active class.");
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("ZEDCLASS attendance active")
            .setContentText(status)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(status))
            .setContentIntent(contentIntent)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build();
    }

    private void updateNotification() {
        if (!preferences.getBoolean(KEY_ACTIVE, false)) return;
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification());
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(expiryCheck);
        if (locationManager != null && locationListener != null) {
            try { locationManager.removeUpdates(locationListener); } catch (SecurityException ignored) {}
        }
        if (connectivityManager != null && networkCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { connectivityManager.unregisterNetworkCallback(networkCallback); } catch (RuntimeException ignored) {}
        }
        if (legacyReceiverRegistered && legacyNetworkReceiver != null) {
            try { unregisterReceiver(legacyNetworkReceiver); } catch (RuntimeException ignored) {}
        }
        preferences.edit().putBoolean(KEY_ACTIVE, false).apply();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        if (worker != null) worker.shutdown();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}