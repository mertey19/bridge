use reqwest::blocking::{Client, Response};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
pub struct DesktopService {
    client: Client,
    child: Mutex<Child>,
    origin: String,
    key: String,
}
fn decode_service_response(response: Result<Response, reqwest::Error>) -> Result<Value, String> {
    let payload: Value = response
        .map_err(|_| "OFFLINE")?
        .json()
        .map_err(|_| "INVALID")?;
    if let Some(error) = payload["error"].as_str() {
        return Err(error.into());
    }
    Ok(payload)
}
impl DesktopService {
    pub fn launch(entry: &std::path::Path) -> Result<Self, String> {
        let node = entry
            .ancestors()
            .nth(3)
            .ok_or("INVALID")?
            .join(if cfg!(windows) { "node.exe" } else { "node" });
        let mut process = if node.is_file() {
            Command::new(node)
        } else {
            Command::new("node")
        };
        process.env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            process.creation_flags(0x08000000);
        }
        let host = std::env::var("BRIDGE_BIND").unwrap_or_else(|_| "saved".to_string());
        // Node resolves Windows verbatim paths incorrectly when passed as the script argument.
        let mut child = process
            .current_dir(entry.parent().ok_or("INVALID")?)
            .arg(entry.file_name().ok_or("INVALID")?)
            .arg(host)
            .arg(std::env::var("BRIDGE_PORT").unwrap_or_else(|_| "47361".to_string()))
            .env("BRIDGE_TAURI", "1")
            .stdout(Stdio::piped())
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|_| "Node 24")?;
        let bootstrap = (|| -> Result<(Client, String, String), String> {
            let mut lines = BufReader::new(child.stdout.take().ok_or("OFFLINE")?).lines();
            let parse =
                |l: Option<std::io::Result<String>>| l.and_then(Result::ok).ok_or("OFFLINE");
            let _ = parse(lines.next())?;
            let data: Value = serde_json::from_str(&parse(lines.next())?).map_err(|_| "INVALID")?;
            let origin = data["origin"].as_str().ok_or("INVALID")?.to_owned();
            origin
                .strip_prefix("http://127.0.0.1:")
                .ok_or("DENIED")?
                .parse::<u16>()
                .map_err(|_| "DENIED")?;
            let client = Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(130))
                .build()
                .map_err(|_| "OFFLINE")?;
            let login = decode_service_response(
                client
                    .post(format!("{origin}/login"))
                    .header("Origin", &origin)
                    .json(&json!({"code":data["code"]}))
                    .send(),
            )?;
            Ok((
                client,
                origin,
                login["key"].as_str().ok_or("DENIED")?.into(),
            ))
        })();
        match bootstrap {
            Ok((client, origin, key)) => Ok(Self {
                client,
                origin,
                key,
                child: Mutex::new(child),
            }),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(e)
            }
        }
    }
    fn post(&self, path: &str) -> reqwest::blocking::RequestBuilder {
        self.client
            .post(format!("{}/{}", self.origin, path))
            .header("Origin", &self.origin)
            .bearer_auth(&self.key)
    }
    pub fn send(&self, command: Value) -> Result<Value, String> {
        decode_service_response(self.post("api").json(&command).send())
    }
    pub fn upload(
        &self,
        pin: &str,
        name: &str,
        kind: &str,
        body: reqwest::blocking::Body,
    ) -> Result<Value, String> {
        let encoded =
            percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC)
                .to_string();
        decode_service_response(
            self.post("upload")
                .header("X-Name", encoded)
                .header("X-Peer", pin)
                .header("X-Kind", kind)
                .body(body)
                .send(),
        )
    }
    pub fn shutdown(&self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
impl Drop for DesktopService {
    fn drop(&mut self) {
        self.shutdown()
    }
}
