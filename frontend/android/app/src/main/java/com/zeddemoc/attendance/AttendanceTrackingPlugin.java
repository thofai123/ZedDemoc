package com.zeddemoc.attendance;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "AttendanceTracking",
    permissions = {
        @Permission(
            alias = "location",
            strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }
        ),
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class AttendanceTrackingPlugin extends Plugin {

    @PluginMethod
    public void startTracking(PluginCall call) {
        if (!hasFineLocation()) {
            requestPermissionForAlias("location", call, "resumeStartAfterPermissions");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission()) {
            requestPermissionForAlias("notifications", call, "resumeStartAfterPermissions");
            return;
        }
        startServiceForCall(call);
    }

    @PermissionCallback
    private void resumeStartAfterPermissions(PluginCall call) {
        if (!hasFineLocation()) {
            call.reject("Precise location permission is required for 100m attendance checks.");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission()) {
            call.reject("Allow notifications so Android can show the required attendance tracking notice.");
            return;
        }
        startServiceForCall(call);
    }

    private boolean hasFineLocation() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasNotificationPermission() {
        return Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(
            getContext(), Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private void startServiceForCall(PluginCall call) {
        String recordId = call.getString("recordId");
        String sessionToken = call.getString("sessionToken");
        String apiBaseUrl = call.getString("apiBaseUrl");
        String checkInTime = call.getString("checkInTime");
        String expiresAt = call.getString("expiresAt");
        String studentName = call.getString("studentName", "Student");
        if (recordId == null || sessionToken == null || apiBaseUrl == null || checkInTime == null || expiresAt == null) {
            call.reject("Attendance tracking needs the active record, session, API URL, check-in time, and session expiry.");
            return;
        }
        Uri apiUri = Uri.parse(apiBaseUrl);
        if (!"https".equalsIgnoreCase(apiUri.getScheme()) && !"http".equalsIgnoreCase(apiUri.getScheme())) {
            call.reject("A valid ZEDCLASS API URL is required.");
            return;
        }

        Intent intent = new Intent(getContext(), AttendanceTrackingService.class);
        intent.setAction(AttendanceTrackingService.ACTION_START);
        intent.putExtra(AttendanceTrackingService.EXTRA_RECORD_ID, recordId);
        intent.putExtra(AttendanceTrackingService.EXTRA_SESSION_TOKEN, sessionToken);
        intent.putExtra(AttendanceTrackingService.EXTRA_API_BASE_URL, apiBaseUrl.replaceAll("/+$", ""));
        intent.putExtra(AttendanceTrackingService.EXTRA_CHECK_IN_TIME, checkInTime);
        intent.putExtra(AttendanceTrackingService.EXTRA_EXPIRES_AT, expiresAt);
        intent.putExtra(AttendanceTrackingService.EXTRA_STUDENT_NAME, studentName);
        ContextCompat.startForegroundService(getContext(), intent);

        JSObject result = new JSObject();
        result.put("started", true);
        result.put("recordId", recordId);
        call.resolve(result);
    }

    @PluginMethod
    public void stopTracking(PluginCall call) {
        getContext().stopService(new Intent(getContext(), AttendanceTrackingService.class));
        call.resolve();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        SharedPreferences preferences = getContext().getSharedPreferences(
            AttendanceTrackingService.PREFERENCES_NAME, 0
        );
        JSObject result = new JSObject();
        result.put("isTracking", preferences.getBoolean(AttendanceTrackingService.KEY_ACTIVE, false));
        result.put("recordId", preferences.getString(AttendanceTrackingService.KEY_RECORD_ID, null));
        result.put("pendingCount", getPendingCount(preferences.getString(AttendanceTrackingService.KEY_PENDING_PINGS, "[]")));
        String lastError = preferences.getString("lastError", null);
        if (lastError != null) result.put("lastError", lastError);
        try {
            String latest = preferences.getString(AttendanceTrackingService.KEY_LATEST_RESULT, null);
            if (latest != null) result.put("latest", new JSObject(latest));
        } catch (JSONException ignored) {
            // The status is still useful if an earlier version left malformed cached data.
        }
        call.resolve(result);
    }

    private int getPendingCount(String encoded) {
        try {
            return new JSONArray(encoded).length();
        } catch (JSONException ignored) {
            return 0;
        }
    }

    @PluginMethod
    public void getLaunchUrl(PluginCall call) {
        JSObject result = new JSObject();
        Intent intent = getActivity() == null ? null : getActivity().getIntent();
        Uri data = intent == null ? null : intent.getData();
        if (data != null) result.put("url", data.toString());
        call.resolve(result);
    }

    @Override
    public void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data != null && "zedclass".equals(data.getScheme()) && "session".equals(data.getHost())) {
            JSObject event = new JSObject();
            event.put("url", data.toString());
            notifyListeners("sessionLinkOpened", event);
        }
    }
}