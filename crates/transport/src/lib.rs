use reqwest::blocking::{Client, Response};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
pub struct DesktopService {
    client: Client,
    child: Mutex<Child>,
    origin: String,
    session_key: String,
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
    pub fn launch(server_script: &std::path::Path) -> Result<Self, String> {
        let node_executable = server_script
            .ancestors()
            .nth(3)
            .ok_or("INVALID")?
            .join(if cfg!(windows) { "node.exe" } else { "node" });
        let mut process = if node_executable.is_file() {
            Command::new(node_executable)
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
            .current_dir(server_script.parent().ok_or("INVALID")?)
            .arg(server_script.file_name().ok_or("INVALID")?)
            .arg(host)
            .arg(std::env::var("BRIDGE_PORT").unwrap_or_else(|_| "47361".to_string()))
            .env("BRIDGE_TAURI", "1")
            .stdout(Stdio::piped())
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|_| "Node 24")?;
        let bootstrap = (|| -> Result<(Client, String, String), String> {
            let mut output_lines = BufReader::new(child.stdout.take().ok_or("OFFLINE")?).lines();
            let read_line =
                |line: Option<std::io::Result<String>>| line.and_then(Result::ok).ok_or("OFFLINE");
            let _startup_banner = read_line(output_lines.next())?;
            let connection_info: Value =
                serde_json::from_str(&read_line(output_lines.next())?).map_err(|_| "INVALID")?;
            let origin = connection_info["origin"]
                .as_str()
                .ok_or("INVALID")?
                .to_owned();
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
                    .json(&json!({"code":connection_info["code"]}))
                    .send(),
            )?;
            Ok((
                client,
                origin,
                login["key"].as_str().ok_or("DENIED")?.into(),
            ))
        })();
        match bootstrap {
            Ok((client, origin, session_key)) => Ok(Self {
                client,
                origin,
                session_key,
                child: Mutex::new(child),
            }),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(error)
            }
        }
    }
    fn post(&self, path: &str) -> reqwest::blocking::RequestBuilder {
        self.client
            .post(format!("{}/{}", self.origin, path))
            .header("Origin", &self.origin)
            .bearer_auth(&self.session_key)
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
        let encoded_name =
            percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC)
                .to_string();
        decode_service_response(
            self.post("upload")
                .header("X-Name", encoded_name)
                .header("X-Peer", pin)
                .header("X-Kind", kind)
                .body(body)
                .send(),
        )
    }
    pub fn shutdown(&self) {
        if let Ok(mut child) = self.child.lock() {
            // EOF lets the service revoke phone access and remove unsaved offers before exit.
            drop(child.stdin.take());
            for _ in 0..40 {
                if let Ok(Some(_)) = child.try_wait() {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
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
