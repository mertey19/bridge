package org.bridgelocal.android;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.net.ssl.X509TrustManager;

final class BridgeClient {
    private static final String ALIAS = "BridgeLocal-client-v1";
    static final int LIMIT = 32 * 1024 * 1024;
    private static final int CHUNK_BYTES = 262144;
    private final String origin;
    private final SSLContext tls;
    final String fingerprint;
    final String pin;

    static void require(boolean valid) throws IOException {
        if (!valid)
            throw new IOException("Invalid Bridge message");
    }

    private static String digest(byte[] data) throws Exception {
        StringBuilder result = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(data))
            result.append(String.format(Locale.ROOT, "%02x", value & 255));
        return result.toString();
    }

    private static synchronized KeyStore loadClientIdentity() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(ALIAS)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec
                            .Builder(ALIAS, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                            // Android's TLS provider passes the precomputed handshake digest to
                            // Keystore.
                            .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256,
                                    KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                            .setCertificateNotAfter(
                                    new Date(System.currentTimeMillis() + 5L * 365 * 86400000))
                            .build());
            generator.generateKeyPair();
        }
        return store;
    }

    BridgeClient(JSONObject endpoint) throws Exception {
        String host = endpoint.getString("host");
        int port = endpoint.getInt("port");
        pin = endpoint.getString("pin");
        require(endpoint.getInt("v") == 1 && pin.matches("[a-f0-9]{64}") && port > 0 && port <= 65535);
        require(host.equals("127.0.0.1")
                || host.matches("(?:10\\.|192\\.168\\.|172\\.(?:1[6-9]|2[0-9]|3[01])\\.).+"));
        String[] addressOctets = host.split("\\.", -1);
        require(addressOctets.length == 4);
        for (String octet : addressOctets)
            require(octet.matches("0|[1-9][0-9]{0,2}") && Integer.parseInt(octet) <= 255);
        origin = "https://" + host + ":" + port + "/v1/";
        KeyStore store = loadClientIdentity();
        X509Certificate certificate = (X509Certificate) store.getCertificate(ALIAS);
        PrivateKey key = (PrivateKey) store.getKey(ALIAS, null);
        fingerprint = digest(certificate.getEncoded());
        X509ExtendedKeyManager client = new X509ExtendedKeyManager() {
            public String chooseClientAlias(
                    String[] types, java.security.Principal[] issuers, java.net.Socket socket) {
                return ALIAS;
            }
            public String chooseEngineClientAlias(
                    String[] types, java.security.Principal[] issuers, javax.net.ssl.SSLEngine engine) {
                return ALIAS;
            }
            public String[] getClientAliases(String type, java.security.Principal[] issuers) {
                return new String[] {ALIAS};
            }
            public String[] getServerAliases(String type, java.security.Principal[] issuers) {
                return null;
            }
            public String chooseServerAlias(
                    String type, java.security.Principal[] issuers, java.net.Socket socket) {
                return null;
            }
            public X509Certificate[] getCertificateChain(String alias) {
                return ALIAS.equals(alias) ? new X509Certificate[] {certificate} : null;
            }
            public PrivateKey getPrivateKey(String alias) {
                return ALIAS.equals(alias) ? key : null;
            }
        };
        X509TrustManager trusted = new X509TrustManager() {
            public void checkServerTrusted(X509Certificate[] chain, String type)
                    throws CertificateException {
                try {
                    require(chain.length > 0 && pin.equals(digest(chain[0].getEncoded())));
                } catch (Exception error) {
                    throw new CertificateException(error);
                }
            }
            public void checkClientTrusted(X509Certificate[] chain, String type)
                    throws CertificateException {
                throw new CertificateException();
            }
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        };
        tls = SSLContext.getInstance("TLSv1.3");
        tls.init(new KeyManager[] {client}, new TrustManager[] {trusted}, null);
    }

    static byte[] read(InputStream stream, int limit) throws IOException {
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted() || output.size() + count > limit)
                    throw new IOException("Transfer limit");
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    private byte[] postRequest(String route, byte[] body, boolean binary) throws Exception {
        require(!Thread.currentThread().isInterrupted());
        HttpsURLConnection request =
                (HttpsURLConnection) new URL(origin + route).openConnection(Proxy.NO_PROXY);
        request.setSSLSocketFactory(tls.getSocketFactory());
        request.setHostnameVerifier((host, session) -> {
            try {
                return pin.equals(digest(session.getPeerCertificates()[0].getEncoded()));
            } catch (Exception error) {
                return false;
            }
        });
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        request.setConnectTimeout(7000);
        request.setReadTimeout(route.equals("pair") ? 125000 : 20000);
        request.setRequestMethod("POST");
        request.setRequestProperty(
                "Content-Type", binary ? "application/octet-stream" : "application/json");
        request.setFixedLengthStreamingMode(body.length);
        request.setDoOutput(true);
        try {
            try (OutputStream output = request.getOutputStream()) {
                output.write(body);
            }
            require(request.getResponseCode() == 200);
            return read(request.getInputStream(), CHUNK_BYTES);
        } finally {
            request.disconnect();
        }
    }

    private byte[] encodeMessage(JSONObject message) throws Exception {
        return message.put("v", 1).toString().getBytes(StandardCharsets.UTF_8);
    }

    private JSONObject parseReply(byte[] bytes) throws Exception {
        JSONObject message = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        require(message.getInt("v") == 1 && message.isNull("error"));
        return message;
    }

    private JSONObject sendCommand(String route, JSONObject body) throws Exception {
        return parseReply(postRequest(route, encodeMessage(body), false));
    }

    JSONObject pair(JSONObject invite) throws Exception {
        String token = invite.getString("token");
        require(token.matches("[a-f0-9]{64}") && invite.getLong("expires") > System.currentTimeMillis());
        String name = sendCommand("pair",
                new JSONObject()
                        .put("name", "Android " + Build.MODEL.replaceAll("[^A-Za-z0-9 _-]", "_").trim())
                        .put("token", token))
                              .getString("name");
        return new JSONObject()
                .put("host", invite.getString("host"))
                .put("port", invite.getInt("port"))
                .put("v", 1)
                .put("pin", pin)
                .put("name", name);
    }

    JSONObject presentation(String operation, int x, int y) throws Exception {
        JSONObject payload = new JSONObject()
                                     .put("id", UUID.randomUUID().toString())
                                     .put("at", System.currentTimeMillis())
                                     .put("op", operation);
        if ("laser".equals(operation)) {
            require(x >= 0 && x <= 1000 && y >= 0 && y <= 1000);
            payload.put("x", x).put("y", y);
        }
        return sendCommand("presentation", payload);
    }

    void send(String name, byte[] data) throws Exception {
        send(name, data, percent -> {});
    }

    void send(String name, byte[] data, java.util.function.IntConsumer progress) throws Exception {
        String id = UUID.randomUUID().toString(), sha = digest(data);
        JSONObject offer = new JSONObject()
                                   .put("id", id)
                                   .put("name", name)
                                   .put("kind", "file")
                                   .put("size", data.length)
                                   .put("sha", sha);
        JSONObject state = sendCommand("offer", offer);
        for (int approvalPoll = 0; approvalPoll < 80 && "pending".equals(state.getString("status"));
                approvalPoll++) {
            Thread.sleep(1500);
            state = sendCommand("offer", offer);
        }
        if ("pending".equals(state.getString("status")))
            sendCommand("cancel/" + id, new JSONObject());
        int offset = 0;
        do {
            require("receiving".equals(state.getString("status")) && offset == state.getLong("offset"));
            int end = Math.min(data.length, offset + CHUNK_BYTES);
            state = parseReply(postRequest(
                    "chunk/" + id + "/" + offset, Arrays.copyOfRange(data, offset, end), true));
            offset = end;
            progress.accept(data.length == 0 ? 100 : (int) (100L * end / data.length));
        } while (offset < data.length);
        require("done".equals(state.getString("status")) && sha.equals(state.getString("sha"))
                && state.getLong("offset") == offset);
    }

    JSONArray inbox() throws Exception {
        JSONArray pending = sendCommand("poll", new JSONObject()).getJSONArray("items");
        JSONArray files = new JSONArray();
        for (int offerIndex = 0; offerIndex < pending.length(); offerIndex++) {
            JSONObject item = pending.getJSONObject(offerIndex);
            long size = item.getLong("size");
            if ("file".equals(item.getString("kind")) && size >= 0 && size <= LIMIT
                    && item.getString("id").matches("[0-9a-f-]{36}")
                    && item.getString("sha").matches("[0-9a-f]{64}"))
                files.put(item);
        }
        return files;
    }

    byte[] receive(JSONObject item) throws Exception {
        int size = item.getInt("size");
        require(size >= 0 && size <= LIMIT);
        byte[] data = new byte[size];
        for (int offset = 0; offset < size; offset += CHUNK_BYTES) {
            byte[] chunk = postRequest("read/" + item.getString("id"),
                    encodeMessage(new JSONObject().put("offset", offset)), false);
            require(chunk.length == Math.min(CHUNK_BYTES, size - offset));
            System.arraycopy(chunk, 0, data, offset, chunk.length);
        }
        require(digest(data).equals(item.getString("sha")));
        return data;
    }

    void finish(JSONObject item, boolean accepted) throws Exception {
        sendCommand((accepted ? "receipt/" : "decline/") + item.getString("id"), item);
    }
}
