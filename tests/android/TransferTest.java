package org.bridgelocal.android;

import android.app.Activity;
import android.app.Instrumentation;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.JSONObject;

/** Runs only in the instrumentation build on a disposable emulator. */
public final class TransferTest extends Instrumentation {
    private String invitation;

    @Override public void onCreate(Bundle args) {
        invitation=args.getString("invitation");
        start();
    }

    @Override public void onStart() {
        Bundle report=new Bundle();
        try {
            JSONObject invite=new JSONObject(new String(Base64.decode(invitation,Base64.URL_SAFE),StandardCharsets.UTF_8));
            BridgeClient client=new BridgeClient(invite);
            JSONObject paired=client.pair(invite);
            if(paired.has("token"))throw new AssertionError("Saved an invitation token");
            BridgeClient reopened=new BridgeClient(paired);
            if(!client.fingerprint.equals(reopened.fingerprint))throw new AssertionError("Changed client identity");
            byte[] sent=new byte[300007];
            Arrays.fill(sent,(byte)41);
            reopened.send("from-android.bin",sent);
            JSONObject file=reopened.inbox().getJSONObject(0);
            Arrays.fill(sent,(byte)63);
            if(!Arrays.equals(sent,reopened.receive(file)))throw new AssertionError("Returned file mismatch");
            reopened.finish(file,true);
            if(reopened.inbox().length()!=0)throw new AssertionError("Receipt was lost");
            report.putString("result","BridgeTransferPassed");
            finish(Activity.RESULT_OK,report);
        } catch(Throwable failure) {
            report.putString("failure",Log.getStackTraceString(failure));
            finish(Activity.RESULT_CANCELED,report);
        }
    }
}
