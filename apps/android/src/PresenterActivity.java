package org.bridgelocal.android;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class PresenterActivity extends Activity {
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService commandExecutor = Executors.newSingleThreadExecutor();
    private final Runnable previewRefresh = this::refreshPreview;
    private BridgeClient client;
    private JSONObject endpoint;
    private TextView status, notes, slideNumber;
    private FrameLayout laserPad;
    private ImageView currentSlide, nextSlide;
    private View pointer;
    private Switch previewSwitch;
    private Chronometer elapsed;
    private Button blackoutButton;
    private boolean commandPending, inForeground, clockStarted;
    private int sessionGeneration;

    private int dp(int densityIndependentPixels) {
        return Math.round(getResources().getDisplayMetrics().density * densityIndependentPixels);
    }

    private TextView addLabel(LinearLayout parent, String title, int size) {
        TextView label = new TextView(this);
        label.setText(title);
        label.setTextSize(size);
        label.setTextColor(Color.WHITE);
        label.setPadding(0, dp(10), 0, dp(10));
        parent.addView(label);
        return label;
    }

    private Button addCommandButton(LinearLayout row, String title, String operation) {
        Button button = new Button(this);
        button.setText(title);
        button.setAllCaps(false);
        button.setTextSize(15);
        button.setPadding(dp(3), 0, dp(3), 0);
        button.setMinHeight(dp(56));
        button.setOnClickListener(view -> sendCommand(operation, 0, 0));
        row.addView(button, new LinearLayout.LayoutParams(0, -2, 1));
        return button;
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            endpoint = new JSONObject(getIntent().getStringExtra("peer"));
        } catch (Exception invalidEndpoint) {
            finish();
            return;
        }
        getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SECURE | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
        LinearLayout screen = new LinearLayout(this);
        screen.setBackgroundColor(0xff101e40);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(dp(16) + insets.getSystemWindowInsetLeft(),
                    dp(14) + insets.getSystemWindowInsetTop(),
                    dp(16) + insets.getSystemWindowInsetRight(),
                    dp(14) + insets.getSystemWindowInsetBottom());
            return insets;
        });
        LinearLayout heading = new LinearLayout(this);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        screen.addView(heading);
        slideNumber = addLabel(heading, "Slide —", 22);
        elapsed = new Chronometer(this);
        elapsed.setTextColor(0xff93d6ff);
        elapsed.setGravity(Gravity.CENTER);
        elapsed.setTextSize(21);
        heading.addView(elapsed, new LinearLayout.LayoutParams(0, -2, 1));
        Button close = new Button(this);
        close.setText("Close");
        close.setAllCaps(false);
        close.setOnClickListener(view -> finish());
        heading.addView(close);
        ScrollView scroll = new ScrollView(this);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(content);
        screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        status = addLabel(
                content, endpoint.optString("name") + " · Tap the pad to point in PowerPoint", 15);
        previewSwitch = new Switch(this);
        previewSwitch.setText("Live preview and notes");
        previewSwitch.setTextColor(Color.WHITE);
        previewSwitch.setMinHeight(dp(48));
        previewSwitch.setOnCheckedChangeListener((button, enabled) -> {
            sessionGeneration++;
            clearPreview();
            if (enabled)
                refreshPreview();
        });
        content.addView(previewSwitch);
        laserPad = new FrameLayout(this);
        laserPad.setBackgroundColor(0xff213967);
        currentSlide = new ImageView(this);
        currentSlide.setContentDescription("Tap to point in PowerPoint");
        laserPad.addView(currentSlide, -1, -1);
        pointer = new View(this);
        GradientDrawable dot = new GradientDrawable();
        dot.setShape(GradientDrawable.OVAL);
        dot.setColor(0xffed2346);
        dot.setStroke(dp(2), Color.WHITE);
        pointer.setBackground(dot);
        pointer.setVisibility(View.GONE);
        laserPad.addView(pointer, dp(16), dp(16));
        content.addView(laserPad, -1, dp(190));
        laserPad.setOnTouchListener((view, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                int x = Math.round(1000 * event.getX() / view.getWidth());
                int y = Math.round(1000 * event.getY() / view.getHeight());
                if (x >= 0 && x <= 1000 && y >= 0 && y <= 1000)
                    sendCommand("laser", x, y);
            }
            return true;
        });
        LinearLayout controls = new LinearLayout(this);
        content.addView(controls);
        addCommandButton(controls, "Start", "start");
        blackoutButton = addCommandButton(controls, "Black out", "black");
        addCommandButton(controls, "Exit show", "exit");
        notes = addLabel(content, "", 17);
        nextSlide = new ImageView(this);
        nextSlide.setContentDescription("Next slide");
        nextSlide.setAdjustViewBounds(true);
        nextSlide.setMaxHeight(dp(160));
        content.addView(nextSlide, -1, -2);
        LinearLayout navigation = new LinearLayout(this);
        screen.addView(navigation);
        addCommandButton(navigation, "Previous", "previous");
        addCommandButton(navigation, "Next", "next");
        setContentView(screen);
    }

    private void clearPreview() {
        mainHandler.removeCallbacks(previewRefresh);
        currentSlide.setImageDrawable(null);
        nextSlide.setImageDrawable(null);
        notes.setText("");
    }

    private void refreshPreview() {
        if (!inForeground || !previewSwitch.isChecked())
            return;
        if (commandPending)
            mainHandler.postDelayed(previewRefresh, 350);
        else
            sendCommand("preview", 0, 0);
    }

    private static Bitmap decodeThumbnail(String encoded) {
        if (encoded.isEmpty() || encoded.length() > 105336)
            return null;
        byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        if (!"image/jpeg".equals(bounds.outMimeType) || bounds.outWidth > 640 || bounds.outHeight > 2560)
            return null;
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
    }

    private void sendCommand(String operation, int x, int y) {
        if (!inForeground || commandPending)
            return;
        commandPending = true;
        int requestGeneration = sessionGeneration;
        commandExecutor.submit(() -> {
            try {
                if (client == null)
                    client = new BridgeClient(endpoint);
                JSONObject response = client.presentation(operation, x, y);
                Bitmap current = decodeThumbnail(response.optString("image", ""));
                Bitmap next = decodeThumbnail(response.optString("next", ""));
                mainHandler.post(() -> {
                    commandPending = false;
                    if (!inForeground || sessionGeneration != requestGeneration)
                        return;
                    status.setText(endpoint.optString("name") + " · Tap to point in PowerPoint");
                    if ("laser".equals(operation)) {
                        pointer.setX(laserPad.getWidth() * x / 1000f - dp(8));
                        pointer.setY(laserPad.getHeight() * y / 1000f - dp(8));
                        pointer.setVisibility(View.VISIBLE);
                        mainHandler.removeCallbacks(hidePointer);
                        mainHandler.postDelayed(hidePointer, 1250);
                        return;
                    }
                    clearPreview();
                    slideNumber.setText("Slide " + response.optString("slide", "—"));
                    blackoutButton.setText(response.optBoolean("black") ? "Restore" : "Black out");
                    if ("exit".equals(operation) || !response.optBoolean("running", true)) {
                        previewSwitch.setChecked(false);
                        clockStarted = false;
                        elapsed.stop();
                        slideNumber.setText("Slide —");
                        return;
                    }
                    if (!clockStarted) {
                        elapsed.setBase(SystemClock.elapsedRealtime());
                        elapsed.start();
                        clockStarted = true;
                    }
                    if (previewSwitch.isChecked()) {
                        if (current != null && laserPad.getWidth() > 0) {
                            laserPad.getLayoutParams().height =
                                    laserPad.getWidth() * current.getHeight() / current.getWidth();
                            laserPad.requestLayout();
                            currentSlide.setImageBitmap(current);
                        }
                        String text = response.optString("notes", "");
                        notes.setText((text.isEmpty() ? "" : "Speaker notes\n" + text)
                                + (next == null ? "" : "\nNext slide"));
                        nextSlide.setImageBitmap(next);
                        mainHandler.postDelayed(
                                previewRefresh, "preview".equals(operation) ? 2200 : 150);
                    }
                });
            } catch (Exception unavailable) {
                mainHandler.post(() -> {
                    commandPending = false;
                    if (inForeground && sessionGeneration == requestGeneration) {
                        clearPreview();
                        previewSwitch.setChecked(false);
                        status.setText("Check the foreground slide show, network and presentation "
                                       + "permissions.");
                    }
                });
            }
        });
    }

    private final Runnable hidePointer = () -> pointer.setVisibility(View.GONE);
    @Override
    protected void onResume() {
        super.onResume();
        inForeground = true;
    }
    @Override
    protected void onPause() {
        inForeground = false;
        sessionGeneration++;
        if (previewSwitch != null) {
            previewSwitch.setChecked(false);
            clearPreview();
        }
        super.onPause();
    }
    @Override
    protected void onDestroy() {
        commandExecutor.shutdownNow();
        mainHandler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
