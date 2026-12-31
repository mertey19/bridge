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
    private final ExecutorService transfers=Executors.newSingleThreadExecutor();
    private static final int PICK=10, SAVE=11;
    private LinearLayout screen;
    private TextView status;
    private BridgeClient client;
    private JSONObject destination, incoming;
    private Uri shared;
    private boolean busy;

    private interface Task {void run() throws Exception;}

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        ScrollView scroll=new ScrollView(this);
        scroll.setBackgroundColor(0xfff3f6fc);
        screen=new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setPadding(dp(24),dp(48),dp(24),dp(52));
        scroll.addView(screen);
        scroll.setOnApplyWindowInsetsListener((view,insets)->{
            view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(scroll);
        if(Intent.ACTION_SEND.equals(getIntent().getAction())){
            Object extra=getIntent().getParcelableExtra(Intent.EXTRA_STREAM);
            if(extra instanceof Uri && "content".equals(((Uri)extra).getScheme()))shared=(Uri)extra;
        }
        if(state!=null && state.containsKey("incoming")){
            try {incoming=new JSONObject(state.getString("incoming"));}catch(Exception ignored){}
        }
        try {
            String saved=getPreferences(0).getString("peer",null);
            if(saved!=null)destination=new JSONObject(saved);
        }catch(Exception ignored){}
        render();
    }

    @Override protected void onSaveInstanceState(Bundle state){
        if(incoming!=null)state.putString("incoming",incoming.toString());
        super.onSaveInstanceState(state);
    }
    @Override protected void onDestroy(){
        transfers.shutdownNow();
        super.onDestroy();
    }

    private int dp(int value){return Math.round(getResources().getDisplayMetrics().density*value);}
    private TextView text(String value,int size){
        TextView label=new TextView(this);
        label.setText(value);
        label.setTextSize(size);
        label.setTextColor(size>=20?0xff142345:0xff485c79);
        if(size>=20)label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setPadding(0,dp(7),0,dp(8));
        screen.addView(label);
        return label;
    }
    private void button(String title,View.OnClickListener onClick){
        Button button=new Button(this);
        button.setText(title);
        button.setAllCaps(false);
        button.setTextColor(Color.WHITE);
        button.setTextSize(16);
        GradientDrawable fill=new GradientDrawable();
        fill.setCornerRadius(dp(14));
        fill.setColor(0xff255cea);
        button.setBackground(fill);
        button.setMinHeight(dp(52));
        button.setOnClickListener(view->{if(!busy)onClick.onClick(view);});
        LinearLayout.LayoutParams layout=new LinearLayout.LayoutParams(-1,-2);
        layout.setMargins(0,dp(6),0,dp(6));
        screen.addView(button,layout);
    }
    private void message(String description){runOnUiThread(()->{if(!isDestroyed())status.setText(description);});}
    private void run(String description,Task task){
        if(busy)return;
        busy=true;
        message(description);
        transfers.submit(()->{
            try {
                if(destination!=null && client==null)client=new BridgeClient(destination);
                task.run();
            } catch(Exception error){
                message("Could not finish. Check the invitation, file permissions and local network.");
            } finally {runOnUiThread(()->busy=false);}
        });
    }

    private void render(){
        screen.removeAllViews();
        text("Bridge",36);
        text("LOCAL TRANSFERS    /    ANDROID",12);
        status=text("",15);
        status.setTextIsSelectable(true);
        if(destination==null){
            text("Connect a computer",23);
            text("Open Bridge on the same Wi-Fi network. Copy the invitation from the pairing screen or scan its QR with your phone’s camera and paste the text here.",16);
            EditText input=new EditText(this);
            input.setHint("Paste invitation");
            input.setMaxLines(4);
            input.setSaveEnabled(false);
            screen.addView(input);
            button("Pair computer",view->{
                String code=input.getText().toString().trim();
                run("Checking invitation…",()->{
                    BridgeClient.require(code.length()<=4096);
                    JSONObject invite=new JSONObject(code);
                    BridgeClient next=new BridgeClient(invite);
                    message("Compare this fingerprint on your computer before approving.\n"+next.fingerprint);
                    JSONObject endpoint=next.pair(invite);
                    runOnUiThread(()->{
                        if(isDestroyed())return;
                        getPreferences(0).edit().putString("peer",endpoint.toString()).apply();
                        destination=endpoint;
                        client=next;
                        render();
                    });
                });
            });
            return;
        }
        text(destination.optString("name"),23);
        text(destination.optString("host")+"  ·  Files up to 32 MiB",15);
        if(shared!=null)button("Review shared file",view->review(shared));
        button("Choose a file",view->startActivityForResult(
                new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE),PICK));
        button("Check inbox",view->run("Looking for files…",()->{
            JSONArray pending=client.inbox();
            if(pending.length()==0){message("No pending files up to 32 MiB.");return;}
            String[] names=new String[pending.length()];
            for(int index=0;index<names.length;index++)
                names[index]=pending.getJSONObject(index).getString("name");
            runOnUiThread(()->{
                if(isDestroyed())return;
                status.setText("Choose a file to review.");
                new AlertDialog.Builder(this).setTitle("Incoming files").setItems(names,
                    (dialog,index)->reviewIncoming(pending.optJSONObject(index))).show();
            });
        }));
        text("Certificate fingerprint",15);
        text(destination.optString("pin"),13).setTextIsSelectable(true);
        button("Disconnect this computer",view->{
            getPreferences(0).edit().remove("peer").apply();
            client=null;
            destination=null;
            incoming=null;
            render();
        });
    }

    private void reviewIncoming(JSONObject item){
        new AlertDialog.Builder(this).setTitle(item.optString("name"))
            .setMessage(item.optLong("size")+" bytes from "+destination.optString("name"))
            .setPositiveButton("Save as…",(dialog,which)->{
                incoming=item;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream")
                    .putExtra(Intent.EXTRA_TITLE,item.optString("name")),SAVE);
            })
            .setNeutralButton("Later",null)
            .setNegativeButton("Decline",(dialog,which)->run("Declining…",()->{
                client.finish(item,false);
                message("File declined.");
            })).show();
    }

    private void review(Uri file){
        if(!"content".equals(file.getScheme()))return;
        run("Reading file details…",()->{
            try(Cursor details=getContentResolver().query(file,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
                BridgeClient.require(details!=null && details.moveToFirst());
                String name=details.getString(0);
                if(!details.isNull(1) && details.getLong(1)>BridgeClient.LIMIT){message("Choose a file up to 32 MiB.");return;}
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    status.setText("");
                    new AlertDialog.Builder(this).setTitle("Send to "+destination.optString("name")+"?")
                        .setMessage(name).setNegativeButton("Cancel",null)
                        .setPositiveButton("Send",(dialog,which)->run("Waiting for the computer to accept…",()->{
                            byte[] data=BridgeClient.read(getContentResolver().openInputStream(file),BridgeClient.LIMIT);
                            client.send(name,data);
                            message("Delivered and verified.");
                        })).show();
                });
            }
        });
    }

    @Override protected void onActivityResult(int request,int result,Intent reply){
        super.onActivityResult(request,result,reply);
        if(result!=RESULT_OK || reply==null || reply.getData()==null || destination==null)return;
        Uri file=reply.getData();
        if(request==PICK)review(file);
        if(request==SAVE && incoming!=null && "content".equals(file.getScheme())){
            JSONObject item=incoming;
            incoming=null;
            run("Receiving and checking the file…",()->{
                byte[] data=client.receive(item);
                try(OutputStream output=getContentResolver().openOutputStream(file,"wt")){
                    if(output==null)throw new java.io.IOException();
                    output.write(data);
                }
                try{client.finish(item,true);message("Saved and verified.");}
                catch(Exception offline){message("Saved and verified. The computer did not confirm delivery.");}
            });
        }
    }
}
