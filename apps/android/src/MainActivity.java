package org.bridgelocal.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private final ExecutorService transfers = Executors.newSingleThreadExecutor();
    private static final int CHOOSE_FILE = 10, SAVE_FILE = 11;
    private LinearLayout screen, navigation;
    private ScrollView scroll;
    private ProgressBar progress;
    private String selectedTab = "Send";
    private final java.util.LinkedHashMap<Uri, String> recentFiles = new java.util.LinkedHashMap<>();
    private TextView status;
    private BridgeClient client;
    private JSONObject destination, incoming;
    private Uri shared;
    private boolean transferInProgress;

    private interface Task {
        void run() throws Exception;
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(0xfff3f6fc);
        screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setPadding(dp(20), dp(20), dp(20), dp(32));
        scroll.addView(screen);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        navigation = new LinearLayout(this);
        navigation.setPadding(dp(6), dp(8), dp(6), dp(8));
        root.addView(navigation);
        setContentView(root);
        if (Intent.ACTION_SEND.equals(getIntent().getAction())) {
            Object extra = getIntent().getParcelableExtra(Intent.EXTRA_STREAM);
            if (extra instanceof Uri && "content".equals(((Uri) extra).getScheme()))
                shared = (Uri) extra;
        }
        if (state != null && state.containsKey("incoming")) {
            try {
                incoming = new JSONObject(state.getString("incoming"));
            } catch (Exception ignored) {
            }
        }
        try {
            String saved = getPreferences(0).getString("peer", null);
            if (saved != null)
                destination = new JSONObject(saved);
        } catch (Exception ignored) {
        }
        render();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        if (incoming != null)
            state.putString("incoming", incoming.toString());
        super.onSaveInstanceState(state);
    }
    @Override
    protected void onDestroy() {
        transfers.shutdownNow();
        super.onDestroy();
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }
    private TextView addLabel(String value, int size) {
        TextView label = new TextView(this);
        label.setText(value);
        label.setTextSize(size);
        label.setTextColor(size >= 20 ? 0xff142345 : 0xff485c79);
        if (size >= 20)
            label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setPadding(0, dp(7), 0, dp(8));
        screen.addView(label);
        return label;
    }
    private void addActionButton(String title, View.OnClickListener onClick) {
        Button button = new Button(this);
        button.setText(title);
        button.setAllCaps(false);
        button.setTextColor(Color.WHITE);
        button.setTextSize(16);
        GradientDrawable fill = new GradientDrawable();
        fill.setCornerRadius(dp(14));
        fill.setColor(0xff255cea);
        button.setBackground(fill);
        button.setMinHeight(dp(52));
        button.setOnClickListener(view -> {
            if (!transferInProgress)
                onClick.onClick(view);
        });
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, -2);
        layout.setMargins(0, dp(6), 0, dp(6));
        screen.addView(button, layout);
    }
    private void showStatus(String description) {
        runOnUiThread(() -> {
            if (!isDestroyed())
                status.setText(description);
        });
    }
    private void runTransfer(String description, Task task) {
        if (transferInProgress)
            return;
        transferInProgress = true;
        progress.setProgress(0);
        progress.setVisibility(View.VISIBLE);
        showStatus(description);
        transfers.submit(() -> {
            try {
                if (destination != null && client == null)
                    client = new BridgeClient(destination);
                task.run();
            } catch (Exception error) {
                showStatus(
                        "Could not finish. Check the invitation, file permissions and local network.");
            } finally {
                runOnUiThread(() -> {
                    transferInProgress = false;
                    progress.setVisibility(View.GONE);
                });
            }
        });
    }

    private void renderNavigation() {
        navigation.removeAllViews();
        if (destination == null)
            return;
        for (String name : new String[] {"Send", "Gallery", "Remote", "Device"}) {
            boolean active = selectedTab.equals(name);
            Button item = new Button(this);
            item.setText(name);
            item.setTextSize(13);
            item.setAllCaps(false);
            item.setSelected(active);
            item.setTextColor(active ? 0xff204fce : 0xff485c79);
            item.setBackgroundColor(active ? 0xffe6efff : Color.WHITE);
            item.setMinHeight(dp(52));
            item.setPadding(0, 0, 0, 0);
            item.setOnClickListener(view -> {
                if (transferInProgress)
                    return;
                if ("Remote".equals(name)) {
                    startActivity(new Intent(this, PresenterActivity.class)
                                    .putExtra("peer", destination.toString()));
                } else {
                    selectedTab = name;
                    render();
                }
            });
            navigation.addView(item, new LinearLayout.LayoutParams(0, -2, 1));
        }
    }

    private void renderDeviceCard() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable fill = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR, new int[] {0xff102146, 0xff255cea});
        fill.setCornerRadius(dp(22));
        card.setBackground(fill);
        card.setPadding(dp(20), dp(18), dp(20), dp(22));
        screen.addView(card, new LinearLayout.LayoutParams(-1, -2));
        TextView label = new TextView(this);
        label.setText("PAIRED COMPUTER");
        label.setTextColor(0xffb8d9ff);
        label.setLetterSpacing(.09f);
        label.setTextSize(12);
        card.addView(label);
        TextView name = new TextView(this);
        name.setText(destination.optString("name"));
        name.setTextColor(Color.WHITE);
        name.setTextSize(24);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setPadding(0, dp(8), 0, dp(4));
        card.addView(name);
        TextView details = new TextView(this);
        details.setText(destination.optString("host") + "   ·   Files up to 32 MiB");
        details.setTextColor(0xffdfecff);
        card.addView(details);
    }

    private void sendFile(Uri file, String name) {
        runTransfer("Waiting for the computer to accept…", () -> {
            byte[] data =
                    BridgeClient.read(getContentResolver().openInputStream(file), BridgeClient.LIMIT);
            client.send(name, data, percent -> runOnUiThread(() -> progress.setProgress(percent, true)));
            showStatus("Delivered and verified.");
        });
    }

    private void renderGallery() {
        addLabel("Recent files", 22);
        addLabel("Files selected in this session. Tap Send to share with "
                        + destination.optString("name") + ".",
                15);
        if (recentFiles.isEmpty())
            addLabel("Choose a file in Send to get started.", 16);
        recentFiles.forEach((uri, name) -> {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(android.view.Gravity.CENTER_VERTICAL);
            row.setPadding(dp(10), dp(6), dp(10), dp(6));
            GradientDrawable fill = new GradientDrawable();
            fill.setCornerRadius(dp(14));
            fill.setColor(Color.WHITE);
            row.setBackground(fill);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
            params.setMargins(0, dp(6), 0, dp(6));
            screen.addView(row, params);
            ImageView thumbnail = new ImageView(this);
            thumbnail.setImageResource(android.R.drawable.ic_menu_gallery);
            row.addView(thumbnail, dp(54), dp(54));
            transfers.submit(() -> {
                try {
                    android.graphics.Bitmap image = getContentResolver().loadThumbnail(
                            uri, new android.util.Size(144, 144), null);
                    runOnUiThread(() -> {
                        if (thumbnail.isAttachedToWindow())
                            thumbnail.setImageBitmap(image);
                    });
                } catch (Exception ignored) {
                }
            });
            TextView title = new TextView(this);
            title.setText(name);
            title.setPadding(dp(10), 0, dp(6), 0);
            title.setTextColor(0xff12234a);
            row.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
            Button send = new Button(this);
            send.setAllCaps(false);
            send.setText("Send");
            send.setOnClickListener(view -> {
                if (!transferInProgress)
                    sendFile(uri, name);
            });
            row.addView(send);
        });
    }

    private void render() {
        screen.removeAllViews();
        renderNavigation();
        scroll.scrollTo(0, 0);
        addLabel("Bridge", 32);
        if (destination != null)
            renderDeviceCard();
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setVisibility(View.GONE);
        screen.addView(progress);
        status = addLabel("", 15);
        status.setTextIsSelectable(true);
        if (destination == null) {
            addLabel("Connect a computer", 23);
            addLabel("Open Bridge on the same Wi-Fi network. Copy the invitation from the pairing "
                     + "screen or scan its QR with your phone’s camera and paste the text here.",
                    16);
            EditText input = new EditText(this);
            input.setHint("Paste invitation");
            input.setMaxLines(4);
            input.setSaveEnabled(false);
            screen.addView(input);
            addActionButton("Pair computer", view -> {
                String code = input.getText().toString().trim();
                runTransfer("Checking invitation…", () -> {
                    BridgeClient.require(code.length() <= 4096);
                    JSONObject invite = new JSONObject(code);
                    BridgeClient next = new BridgeClient(invite);
                    showStatus("Compare this fingerprint on your computer before approving.\n"
                            + next.fingerprint);
                    JSONObject endpoint = next.pair(invite);
                    runOnUiThread(() -> {
                        if (isDestroyed())
                            return;
                        getPreferences(0).edit().putString("peer", endpoint.toString()).apply();
                        destination = endpoint;
                        client = next;
                        render();
                    });
                });
            });
            return;
        }
        if ("Gallery".equals(selectedTab)) {
            renderGallery();
            return;
        }
        if ("Device".equals(selectedTab)) {
            renderDeviceSettings();
            return;
        }
        addLabel("Send a file", 22);
        if (shared != null)
            addActionButton("Review shared file", view -> reviewOutgoingFile(shared));
        addActionButton("Choose a file",
                view
                -> startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                                                  .setType("*/*")
                                                  .addCategory(Intent.CATEGORY_OPENABLE),
                        CHOOSE_FILE));
        addActionButton("Check inbox", view -> runTransfer("Looking for files…", () -> {
            JSONArray pending = client.inbox();
            if (pending.length() == 0) {
                showStatus("No pending files up to 32 MiB.");
                return;
            }
            String[] names = new String[pending.length()];
            for (int offerIndex = 0; offerIndex < names.length; offerIndex++)
                names[offerIndex] = pending.getJSONObject(offerIndex).getString("name");
            runOnUiThread(() -> {
                if (isDestroyed())
                    return;
                status.setText("Choose a file to review.");
                new AlertDialog.Builder(this)
                        .setTitle("Incoming files")
                        .setItems(names,
                                (dialog, offerIndex)
                                        -> reviewIncomingFile(pending.optJSONObject(offerIndex)))
                        .show();
            });
        }));
    }

    private void renderDeviceSettings() {
        addLabel("Certificate fingerprint", 15);
        addLabel(destination.optString("pin"), 13).setTextIsSelectable(true);
        addActionButton("Disconnect this computer", view -> {
            getPreferences(0).edit().remove("peer").apply();
            selectedTab = "Send";
            recentFiles.clear();
            client = null;
            destination = null;
            incoming = null;
            render();
        });
    }

    private void reviewIncomingFile(JSONObject item) {
        new AlertDialog.Builder(this)
                .setTitle(item.optString("name"))
                .setMessage(item.optLong("size") + " bytes from " + destination.optString("name"))
                .setPositiveButton("Save as…",
                        (dialog, which) -> {
                            incoming = item;
                            startActivityForResult(
                                    new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                            .addCategory(Intent.CATEGORY_OPENABLE)
                                            .setType("application/octet-stream")
                                            .putExtra(Intent.EXTRA_TITLE, item.optString("name")),
                                    SAVE_FILE);
                        })
                .setNeutralButton("Later", null)
                .setNegativeButton("Decline",
                        (dialog, which)
                                -> runTransfer("Declining…",
                                        () -> {
                                            client.finish(item, false);
                                            showStatus("File declined.");
                                        }))
                .show();
    }

    private void reviewOutgoingFile(Uri file) {
        if (!"content".equals(file.getScheme()))
            return;
        runTransfer("Reading file details…", () -> {
            try (Cursor details = getContentResolver().query(file,
                         new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null,
                         null)) {
                BridgeClient.require(details != null && details.moveToFirst());
                String name = details.getString(0);
                if (!details.isNull(1) && details.getLong(1) > BridgeClient.LIMIT) {
                    showStatus("Choose a file up to 32 MiB.");
                    return;
                }
                runOnUiThread(() -> {
                    if (isDestroyed())
                        return;
                    status.setText("");
                    if (!file.equals(shared)) {
                        recentFiles.put(file, name);
                        if (recentFiles.size() > 12)
                            recentFiles.remove(recentFiles.keySet().iterator().next());
                    }
                    new AlertDialog.Builder(this)
                            .setTitle("Send to " + destination.optString("name") + "?")
                            .setMessage(name)
                            .setNegativeButton("Cancel", null)
                            .setPositiveButton("Send", (dialog, which) -> sendFile(file, name))
                            .show();
                });
            }
        });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent reply) {
        super.onActivityResult(request, result, reply);
        if (result != RESULT_OK || reply == null || reply.getData() == null || destination == null)
            return;
        Uri file = reply.getData();
        if (request == CHOOSE_FILE)
            reviewOutgoingFile(file);
        if (request == SAVE_FILE && incoming != null && "content".equals(file.getScheme())) {
            JSONObject item = incoming;
            incoming = null;
            runTransfer("Receiving and checking the file…", () -> {
                byte[] data = client.receive(item);
                try (OutputStream output = getContentResolver().openOutputStream(file, "wt")) {
                    if (output == null)
                        throw new java.io.IOException();
                    output.write(data);
                }
                try {
                    client.finish(item, true);
                    showStatus("Saved and verified.");
                } catch (Exception offline) {
                    showStatus("Saved and verified. The computer did not confirm delivery.");
                }
            });
        }
    }
}
