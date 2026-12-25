use std::collections::{BTreeMap, HashMap};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, Mutex};
use rustls::pki_types::ServerName;
use tokio_rustls::TlsConnector;
use rustls::client::danger::ServerCertVerifier;

use crate::connection::event::{HistoryItem, IrcEvent};
use crate::debuglog::{DebugLog, Trace};
use crate::crypto::fish::FishCipher;
use crate::protocol::{IrcMessage, IrcPrefix};

fn default_true() -> bool {
    true
}

fn default_plain_prefix() -> String {
    "+p ".to_string()
}

/// FiSH 10 switches from the menu. Defaults match fish_10: encrypt messages, leave
/// NOTICE, ACTION and TOPIC in the clear, plain-prefix `+p `.
#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FishPrefs {
    #[serde(default = "default_true")]
    pub process_outgoing: bool,
    #[serde(default = "default_true")]
    pub process_incoming: bool,
    #[serde(default)]
    pub encrypt_notice: bool,
    #[serde(default)]
    pub encrypt_action: bool,
    #[serde(default)]
    pub encrypt_topic: bool,
    #[serde(default = "default_plain_prefix")]
    pub plain_prefix: String,
    /// 0 off, 1 suffix, 2 prefix. Incoming decrypted lines only.
    #[serde(default)]
    pub mark_incoming: u8,
    #[serde(default)]
    pub nick_track: bool,
}

impl Default for FishPrefs {
    fn default() -> Self {
        Self {
            process_outgoing: true,
            process_incoming: true,
            encrypt_notice: false,
            encrypt_action: false,
            encrypt_topic: false,
            plain_prefix: default_plain_prefix(),
            mark_incoming: 0,
            nick_track: false,
        }
    }
}

impl FishPrefs {
    pub fn normalized(mut self) -> Self {
        self.plain_prefix = self
            .plain_prefix
            .chars()
            .filter(|c| !c.is_control())
            .take(32)
            .collect();
        if self.mark_incoming > 2 {
            self.mark_incoming = 0;
        }
        self
    }
}

/// The mark FiSH 10 draws on a decrypted line: bold, color 12, a middle dot.
const FISH_MARK: &str = "\u{2}\u{3}12·\u{3}\u{2}";

struct PreparedSend {
    wire: String,
    echo: String,
    key: Option<String>,
    encrypted: bool,
}

fn action_inner(text: &str) -> Option<&str> {
    let rest = text.strip_prefix("\u{1}ACTION ")?;
    let inner = rest.strip_suffix('\u{1}')?;
    if inner.contains('\u{1}') {
        return None;
    }
    Some(inner)
}

fn looks_encrypted(text: &str) -> bool {
    let trimmed = text.trim_start();
    trimmed.starts_with("+OK") || trimmed.starts_with("mcps ")
}

fn wants_encryption(verb: &str, text: &str, prefs: &FishPrefs) -> bool {
    if !prefs.process_outgoing {
        return false;
    }
    if verb.eq_ignore_ascii_case("NOTICE") && (!prefs.encrypt_notice || text.starts_with("DH")) {
        return false;
    }
    if verb.eq_ignore_ascii_case("TOPIC") && !prefs.encrypt_topic {
        return false;
    }
    if text.starts_with('\u{1}') {
        return action_inner(text).is_some() && prefs.encrypt_action;
    }
    true
}

/// The body that goes on the wire, the text to show locally, and the key still to apply.
fn prepare_outgoing(verb: &str, text: &str, key: Option<&str>, prefs: &FishPrefs) -> Result<PreparedSend, String> {
    let inner = action_inner(text);
    let visible = inner.unwrap_or(text);
    if !prefs.plain_prefix.is_empty() && visible.starts_with(prefs.plain_prefix.as_str()) {
        let stripped = &visible[prefs.plain_prefix.len()..];
        let wire = match inner {
            Some(_) => format!("\u{1}ACTION {stripped}\u{1}"),
            None => stripped.to_string(),
        };
        return Ok(PreparedSend { echo: wire.clone(), wire, key: None, encrypted: false });
    }
    let encrypt = key.is_some() && wants_encryption(verb, text, prefs);
    if encrypt && inner.is_some() {
        let enc = FishCipher::new(key.unwrap()).encrypt(inner.unwrap())?;
        return Ok(PreparedSend {
            echo: text.to_string(),
            wire: format!("\u{1}ACTION {enc}\u{1}"),
            key: None,
            encrypted: true,
        });
    }
    Ok(PreparedSend {
        wire: text.to_string(),
        echo: text.to_string(),
        key: if encrypt { key.map(str::to_string) } else { None },
        encrypted: encrypt,
    })
}

fn stamp_mark(text: String, prefs: &FishPrefs) -> String {
    match prefs.mark_incoming {
        1 => format!("{text}{FISH_MARK}"),
        2 => format!("{FISH_MARK}{text}"),
        _ => text,
    }
}

/// Decrypts a PRIVMSG or NOTICE body and strips a CTCP ACTION frame.
/// `force_action` is true when the line was an action before decryption.
fn reveal_fish_text(text: &str, key: Option<&str>, prefs: &FishPrefs) -> (String, bool, bool) {
    if !prefs.process_incoming {
        return match action_inner(text) {
            Some(inner) => (inner.to_string(), false, true),
            None => (text.to_string(), false, false),
        };
    }
    let mut display = text.to_string();
    let mut encrypted = false;
    let mut action = false;
    if let Some(inner) = action_inner(text) {
        if looks_encrypted(inner) {
            if let Some(k) = key {
                if let Ok(dec) = FishCipher::new(k).decrypt(inner.trim_start()) {
                    display = ansi_to_irc(&dec);
                    encrypted = true;
                    action = true;
                }
            }
        }
    }
    if !encrypted && looks_encrypted(text) {
        if let Some(k) = key {
            if let Ok(dec) = FishCipher::new(k).decrypt(text.trim_start()) {
                display = ansi_to_irc(&dec);
                encrypted = true;
            }
        }
    }
    if !action {
        if let Some(inner) = action_inner(&display) {
            action = true;
            display = inner.to_string();
        }
    }
    if encrypted {
        display = stamp_mark(display, prefs);
    }
    (display, encrypted, action)
}

fn might_be_fish(text: &str) -> bool {
    if looks_encrypted(text) {
        return true;
    }
    action_inner(text).is_some_and(looks_encrypted)
}

/// The lines of a multiline batch, with every `multiline-concat` part added to the line before it.
fn join_concat_lines(parts: Vec<(String, bool)>) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for (part, concat) in parts {
        match lines.last_mut().filter(|_| concat) {
            Some(last) => last.push_str(&part),
            None => lines.push(part),
        }
    }
    lines
}

/// `reveal_fish_text` for a multiline message. Each line is encrypted on its own, so each is
/// decrypted on its own; a message without encrypted lines is read as one text.
fn reveal_multiline(lines: &[String], key: Option<&str>, prefs: &FishPrefs) -> (String, bool, bool) {
    if !lines.iter().any(|l| might_be_fish(l)) {
        return reveal_fish_text(&lines.join("\n"), None, prefs);
    }
    let shown: Vec<_> = lines.iter().map(|l| reveal_fish_text(l, key, prefs)).collect();
    let text = shown.iter().map(|(text, ..)| text.as_str()).collect::<Vec<_>>().join("\n");
    (text, shown.iter().any(|s| s.1), shown.first().is_some_and(|s| s.2))
}

/// NOTICE and TOPIC lines the FiSH switches apply to. Anything else is sent unchanged.
pub(crate) fn fish_command_parts(line: &str) -> Option<(&str, &str, &str)> {
    let line = line.trim_start();
    let (verb, rest) = line.split_once(' ')?;
    if !verb.eq_ignore_ascii_case("NOTICE") && !verb.eq_ignore_ascii_case("TOPIC") {
        return None;
    }
    let (target, text) = rest.trim_start().split_once(" :")?;
    let target = target.split_whitespace().next()?;
    if target.is_empty() || text.contains(['\r', '\n', '\0']) {
        return None;
    }
    Some((verb, target, text))
}

/// `user@host` of a prefix when the server gave both parts.
fn address_of(p: &IrcPrefix) -> Option<String> {
    match (&p.user, &p.host) {
        (Some(user), Some(host)) => Some(format!("{user}@{host}")),
        _ => None,
    }
}
use crate::proxy::{self, ProxyConfig};
use crate::text::{ansi_to_irc, decode_lossy, is_channel_name_with, split_text};

/// Checks a server by its certificate fingerprint instead of the CA roots. With `pin`
/// set, only that certificate passes. The handshake signatures are checked either way.
/// `strict` makes the unpinned path run full webpki verification (chain of public
/// roots, validity period, host name); `trust_self_signed` additionally accepts a
/// self-signed certificate (the presented cert as its own anchor), so outright junk
/// is still refused. The fingerprint probe uses neither: it connects blind to read
/// the fingerprint the user is about to compare.
#[derive(Debug)]
struct PinnedCertificate {
    pin: Option<[u8; 32]>,
    strict: bool,
    trust_self_signed: bool,
    algorithms: rustls::crypto::WebPkiSupportedAlgorithms,
    provider: Arc<rustls::crypto::CryptoProvider>,
    roots: Arc<rustls::RootCertStore>,
}

impl PinnedCertificate {
    fn new(
        pin: Option<[u8; 32]>,
        strict: bool,
        trust_self_signed: bool,
        provider: Arc<rustls::crypto::CryptoProvider>,
    ) -> Self {
        let algorithms = provider.signature_verification_algorithms;
        Self { pin, strict, trust_self_signed, algorithms, provider, roots: Arc::new(tls_roots()) }
    }

    fn webpki_verify(
        &self,
        end_entity: &rustls::pki_types::CertificateDer<'_>,
        intermediates: &[rustls::pki_types::CertificateDer<'_>],
        server_name: &ServerName<'_>,
        now: rustls::pki_types::UnixTime,
        roots: Arc<rustls::RootCertStore>,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        let verifier = rustls::client::WebPkiServerVerifier::builder_with_provider(roots, self.provider.clone())
            .build()
            .map_err(|e| rustls::Error::General(e.to_string()))?;
        verifier.verify_server_cert(end_entity, intermediates, server_name, &[], now)
    }
}

impl rustls::client::danger::ServerCertVerifier for PinnedCertificate {
    fn verify_server_cert(
        &self,
        end_entity: &rustls::pki_types::CertificateDer<'_>,
        intermediates: &[rustls::pki_types::CertificateDer<'_>],
        server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        match self.pin {
            Some(pin) => {
                let digest = <sha2::Sha256 as sha2::Digest>::digest(end_entity.as_ref());
                if digest.as_slice() == pin {
                    Ok(rustls::client::danger::ServerCertVerified::assertion())
                } else {
                    Err(rustls::Error::General(
                        "the server certificate is not the pinned one: it changed since the first connect".into(),
                    ))
                }
            }
            None if !self.strict => Ok(rustls::client::danger::ServerCertVerified::assertion()),
            None => {
                let first = self.webpki_verify(end_entity, intermediates, server_name, now, self.roots.clone());
                if first.is_ok() || !self.trust_self_signed {
                    return first;
                }
                // Self-signed fallback: the presented certificate anchors itself.
                // Chain, validity period and host name are still checked.
                let mut anchored = rustls::RootCertStore::empty();
                anchored.add_parsable_certificates(std::iter::once(end_entity.clone()));
                let second = self.webpki_verify(
                    end_entity,
                    intermediates,
                    server_name,
                    now,
                    Arc::new(anchored),
                );
                if second.is_ok() { second } else { first }
            }
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.algorithms.supported_schemes()
    }
}

/// A TLS client setup for an HTTPS call: with `pin`, only the certificate with that SHA-256
/// fingerprint is accepted; without it, the normal public authority check applies.
pub fn https_tls_config(pin: Option<&str>) -> Result<rustls::ClientConfig, String> {
    let pin = pin.map(parse_fingerprint).transpose()?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let mut config = rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PinnedCertificate::new(pin, true, false, provider)))
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(config)
}

/// A SHA-256 fingerprint of 64 hex digits, with optional ':' or spaces between them.
pub fn parse_fingerprint(text: &str) -> Result<[u8; 32], String> {
    let hex: String = text.chars().filter(|c| !matches!(c, ':' | ' ')).collect();
    if hex.len() != 64 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("a TLS fingerprint is 64 hex digits (SHA-256)".into());
    }
    let mut out = [0u8; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

/// The SHA-256 fingerprint of the certificate a server presents, as 64 lower-case hex
/// digits. The certificate is not checked. Compare it with a value obtained another way
/// before trusting the network. With `via`, the connection goes through that proxy, as the
/// network's own connection does.
pub async fn probe_tls_fingerprint(
    host: &str,
    port: u16,
    via: Option<(&ProxyConfig, Option<&str>)>,
) -> Result<String, String> {
    probe_tls_certificate(host, port, via).await.map(|(fingerprint, _)| fingerprint)
}

/// Like `probe_tls_fingerprint`, and also tells whether the certificate passes the normal check:
/// a chain to a public certificate authority, a valid date and the host name.
pub async fn probe_tls_certificate(
    host: &str,
    port: u16,
    via: Option<(&ProxyConfig, Option<&str>)>,
) -> Result<(String, bool), String> {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PinnedCertificate::new(None, false, false, provider.clone())))
        .with_no_client_auth();
    let domain = ServerName::try_from(host.to_string())
        .map_err(|e| format!("invalid TLS server name: {e}"))?;
    let timeout = Duration::from_secs(10);
    let tcp = match via {
        Some((proxy_cfg, proxy_pass)) => {
            tokio::time::timeout(timeout, proxy::connect_via(proxy_cfg, proxy_pass, host, port)).await
        }
        None => tokio::time::timeout(timeout, TcpStream::connect((host, port))).await,
    }
    .map_err(|_| "the connection timed out".to_string())?
    .map_err(|e| e.to_string())?;
    let tls = tokio::time::timeout(timeout, TlsConnector::from(Arc::new(config)).connect(domain.clone(), tcp))
        .await
        .map_err(|_| "the TLS handshake timed out".to_string())?
        .map_err(|e| e.to_string())?;
    let (_, connection) = tls.get_ref();
    let (cert, intermediates) = connection
        .peer_certificates()
        .and_then(|certs| certs.split_first())
        .ok_or_else(|| "the server sent no certificate".to_string())?;
    let digest = <sha2::Sha256 as sha2::Digest>::digest(cert.as_ref());
    let fingerprint = digest.iter().map(|b| format!("{b:02x}")).collect();
    let public_ca = passes_public_ca_check(cert, intermediates, &domain, provider);
    Ok((fingerprint, public_ca))
}

fn passes_public_ca_check(
    cert: &rustls::pki_types::CertificateDer<'_>,
    intermediates: &[rustls::pki_types::CertificateDer<'_>],
    server_name: &ServerName<'_>,
    provider: Arc<rustls::crypto::CryptoProvider>,
) -> bool {
    use rustls::client::danger::ServerCertVerifier;
    PinnedCertificate::new(None, true, false, provider)
        .verify_server_cert(cert, intermediates, server_name, &[], rustls::pki_types::UnixTime::now())
        .is_ok()
}

/// The SHA-256 of the certificate the peer of a TLS stream presented, as lower-case hex.
fn peer_fingerprint<S>(tls: &tokio_rustls::client::TlsStream<S>) -> Option<String> {
    let (_, connection) = tls.get_ref();
    let cert = connection.peer_certificates()?.first()?;
    let digest = <sha2::Sha256 as sha2::Digest>::digest(cert.as_ref());
    Some(digest.iter().map(|b| format!("{b:02x}")).collect())
}

/// The trust anchors used to check server certificates.
fn tls_roots() -> rustls::RootCertStore {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    roots
}

/// The bytes for one IRC line. A CR, LF or NUL inside the line would send a second
/// command, so such a line is refused. A CRLF at the end is accepted and not doubled.
/// The text of a WHOIS answer in the form the address book reads: `nick [user@host] name`,
/// `nick idle: N seconds`, `nick is on channel: ...`. Params: our nick first, then the target.
fn whois_line(msg: &IrcMessage) -> Option<String> {
    let p = |i: usize| msg.params.get(i).map(String::as_str).unwrap_or("");
    let nick = p(1);
    if nick.is_empty() {
        return None;
    }
    Some(match msg.command.as_str() {
        "301" => format!("{nick} is away: {}", p(2)),
        "307" => format!("{nick} {}", p(2)),
        "310" => format!("{nick} {}", p(2)),
        "311" => format!("{nick} [{}@{}] {}", p(2), p(3), p(5)),
        "312" => format!("{nick} using server {}", p(2)),
        "313" => format!("{nick} is an IRC operator"),
        "317" => format!("{nick} idle: {} seconds", p(2)),
        "319" => format!("{nick} is on channel: {}", p(2)),
        "320" => format!("{nick} {}", p(2)),
        "330" => format!("{nick} is logged in as {}", p(2)),
        "338" => {
            let extra = p(3);
            if extra.is_empty() {
                format!("{nick} {}", p(2))
            } else {
                format!("{nick} is actually using host {} ({})", p(2), extra)
            }
        }
        "378" => format!("{nick} {}", p(2)),
        "379" => format!("{nick} {}", p(2)),
        "569" => {
            let detail = p(3);
            if detail.is_empty() {
                format!("{nick} {}", p(2))
            } else {
                format!("{nick} {detail}")
            }
        }
        "671" => format!("{nick} {}", p(2)),
        _ => return None,
    })
}

pub(crate) fn wire_line(line: &str) -> Result<String, String> {
    let body = line.strip_suffix("\r\n").unwrap_or(line);
    if body.contains(['\r', '\n', '\0']) {
        return Err("line contains CR, LF or NUL and would send more than one command".into());
    }
    Ok(format!("{body}\r\n"))
}

/// Account and password for SASL PLAIN. The password is not shown in debug output.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct SaslAccount {
    pub account: String,
    pub password: String,
}

impl std::fmt::Debug for SaslAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SaslAccount")
            .field("account", &self.account)
            .field("password", &"<redacted>")
            .finish()
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ConnectConfig {
    pub network: String,
    pub host: String,
    pub port: u16,
    pub use_tls: bool,
    pub nick: String,
    pub username: String,
    pub realname: String,
    pub password: Option<String>,
    /// The nick to try when the first one is taken before registration (433), before the numbered
    /// alternates. Unset, only the numbered alternates are used.
    #[serde(default)]
    pub altnick: Option<String>,
    /// Account and password for SASL PLAIN, used when the server offers SASL. Unset, SASL is not used.
    #[serde(default)]
    pub sasl: Option<SaslAccount>,
    /// SHA-256 fingerprint of the server's certificate, for a network whose certificate is
    /// self-signed. When set, only that certificate is accepted (its chain is not checked);
    /// the handshake signatures still are. Unset, certificates must chain to the web PKI roots.
    #[serde(default)]
    pub tls_fingerprint: Option<String>,
    /// Accept a certificate that is not trusted (typically self-signed) when no fingerprint is
    /// pinned. The handshake signatures are still checked, but the identity is not: the host name
    /// and the issuer are not verified, so anyone who can reach the server can present a
    /// certificate. The fingerprint is reported in the status window after the connect.
    #[serde(default)]
    pub allow_self_signed: bool,
    /// Leave the message of the day (375, 372, 376) out of the status window.
    #[serde(default)]
    pub skip_motd: bool,
}

/// Looks up a FiSH key by "network:target", trying the UI/config network id first
/// (what the key manager saves under), then the server-advertised NETWORK name,
/// then the bare target.
fn find_fish_key<'a>(
    keys: &'a std::collections::HashMap<String, String>,
    config_network: &str,
    isupport_network: &str,
    target: &str,
) -> Option<&'a String> {
    let target = target.to_lowercase();
    [config_network, isupport_network]
        .iter()
        .find_map(|net| keys.get(&format!("{}:{}", net, target).to_lowercase()))
        .or_else(|| keys.get(&target))
}

/// Aborts a spawned task when dropped, so a task cannot outlive the scope that owns it.
struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

pub struct IrcClient {
    config: ConnectConfig,
    /// Moved into the connection task by `connect`. The client keeps no sender of its own, so
    /// the event channel closes as soon as that task ends and the receiving loop can finish.
    event_tx: Option<mpsc::Sender<IrcEvent>>,
    /// Handle of the connection task (connect, TLS, read loop), set by `connect`.
    task: Option<tokio::task::AbortHandle>,
    writer_tx: Option<mpsc::Sender<String>>,
    fish_keys: Arc<Mutex<std::collections::HashMap<String, String>>>,
    fish_network: Arc<Mutex<String>>,
    /// Shared with the app, so a menu change reaches a connection that is already open.
    fish_prefs: Arc<std::sync::Mutex<FishPrefs>>,
    /// Our nick as the server knows it: starts as the configured nick, updated from 001 and NICK.
    own_nick: Arc<std::sync::Mutex<String>>,
    /// Proxy and its password. Memory only; `connect` takes it, so the password
    /// is dropped once the TCP connection is made.
    proxy: Option<(ProxyConfig, Option<String>)>,
    debug_log: Option<Arc<DebugLog>>,
    connect_timeout: Duration,
    /// Set by `shutdown`. The app's event loop reads it instead of locking the client map per line.
    shut_down: std::sync::atomic::AtomicBool,
    /// Set by `retire` when the network is closed. Its connection is no longer current from that
    /// moment, while the QUIT sent during the close can still go out.
    retired: std::sync::atomic::AtomicBool,
    /// Set once a QUIT line was handed to the writer. The user ended this connection, so it is not
    /// reconnected when the server closes it.
    quit_sent: std::sync::atomic::AtomicBool,
}

/// Limit for DNS, TCP and TLS together.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);

/// A connection that stays silent this long is asked for a sign of life (PING).
const PING_AFTER: Duration = Duration::from_secs(120);
/// No line at all within this time after our PING: the connection is dead, even if the socket
/// has not noticed. Without this a host that vanishes leaves the network "connected" for hours.
const PING_TIMEOUT: Duration = Duration::from_secs(60);

/// A failed connect: the step it stopped at and why.
struct ConnectFail {
    step: &'static str,
    reason: String,
}

enum Established {
    Plain(TcpStream),
    Tls(Box<tokio_rustls::client::TlsStream<TcpStream>>),
}

fn yes_no(b: bool) -> &'static str {
    if b {
        "yes"
    } else {
        "no"
    }
}

/// One entry of a channel list from 346 (invites), 348 (excepts) or 367 (bans):
/// `<client> <channel> <mask> [setter [time]]`.
fn channel_list_event(network: &str, params: &[String], list: char) -> Option<IrcEvent> {
    if params.len() < 3 {
        return None;
    }
    let set_by = params.get(3).cloned().unwrap_or_default();
    let set_at = params.get(4).and_then(|t| t.parse::<u64>().ok()).unwrap_or(0);
    Some(IrcEvent::ChannelList {
        network: network.to_string(),
        channel: params[1].clone(),
        list,
        mask: params[2].clone(),
        set_by,
        set_at,
    })
}

/// 473 ERR_INVITEONLYCHAN: `<client> <channel> :Cannot join channel (+i)`.
fn join_refused_event(network: &str, params: &[String]) -> Option<IrcEvent> {
    let channel = params.get(1).filter(|c| !c.is_empty())?;
    Some(IrcEvent::JoinRefused {
        network: network.to_string(),
        channel: channel.clone(),
    })
}

/// DNS, TCP (or proxy) and TLS. `step` always names the phase in progress, so the caller knows
/// where this future was dropped on a timeout. Each phase is logged to `trace`.
async fn establish(
    config: &ConnectConfig,
    proxy: Option<&(ProxyConfig, Option<String>)>,
    trace: &Trace,
    step: &std::sync::Mutex<&'static str>,
) -> Result<Established, ConnectFail> {
    // Registration values go onto their own IRC lines, so a line break in one would send a second
    // command. A fingerprint is a TLS pin: without TLS it would be ignored. Both are refused first.
    let registration = [
        config.password.as_deref().unwrap_or(""),
        config.nick.as_str(),
        config.username.as_str(),
        config.realname.as_str(),
    ];
    if registration.iter().any(|v| v.contains(['\r', '\n', '\0'])) {
        return Err(ConnectFail {
            step: "config",
            reason: "the password, nick, user name and real name must not contain line breaks".into(),
        });
    }
    if config.tls_fingerprint.is_some() && !config.use_tls {
        return Err(ConnectFail { step: "config", reason: "a certificate fingerprint needs TLS".into() });
    }
    let set = |name: &'static str| {
        if let Ok(mut s) = step.lock() {
            *s = name;
        }
    };

    let tcp = match proxy {
        Some((proxy_cfg, proxy_pass)) => {
            set("proxy connect");
            match proxy::connect_via(proxy_cfg, proxy_pass.as_deref(), &config.host, config.port).await {
                Ok(s) => {
                    trace.step("tcp connected", "via proxy");
                    s
                }
                Err(e) => {
                    trace.step("tcp failed", &format!("{:?} (via proxy)", e.kind()));
                    return Err(ConnectFail { step: "proxy connect", reason: e.to_string() });
                }
            }
        }
        None => {
            set("dns");
            let addrs: Vec<SocketAddr> =
                match tokio::net::lookup_host((config.host.as_str(), config.port)).await {
                    Ok(it) => it.collect(),
                    Err(e) => {
                        trace.step("dns failed", &format!("{:?}", e.kind()));
                        return Err(ConnectFail { step: "dns", reason: e.to_string() });
                    }
                };
            if addrs.is_empty() {
                trace.step("dns failed", "no addresses");
                return Err(ConnectFail { step: "dns", reason: "no addresses found".into() });
            }
            trace.step("dns resolved", &format!("{} addresses", addrs.len()));
            set("tcp connect");
            let mut last_err = None;
            let mut stream = None;
            for (i, a) in addrs.iter().enumerate() {
                let which = format!(
                    "addr {}/{} {}",
                    i + 1,
                    addrs.len(),
                    if a.is_ipv6() { "ipv6" } else { "ipv4" }
                );
                trace.step("tcp connecting", &which);
                match TcpStream::connect(a).await {
                    Ok(s) => {
                        trace.step("tcp connected", &which);
                        stream = Some(s);
                        break;
                    }
                    Err(e) => {
                        trace.step("tcp failed", &format!("{:?} ({which})", e.kind()));
                        last_err = Some(e);
                    }
                }
            }
            match stream {
                Some(s) => s,
                None => {
                    let reason = last_err.map(|e| e.to_string()).unwrap_or_default();
                    return Err(ConnectFail { step: "tcp connect", reason });
                }
            }
        }
    };

    if !config.use_tls {
        return Ok(Established::Plain(tcp));
    }

    set("tls handshake");
    // Name the provider. With reqwest's `ring` and rustls' default `aws_lc_rs` both enabled
    // (the app build), `ClientConfig::builder()` panics. The panic ended the connect task
    // without an event, so the UI showed "Connecting" forever.
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let versions = match rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
    {
        Ok(v) => v,
        Err(e) => {
            trace.step("tls failed", &format!("config: {e}"));
            return Err(ConnectFail { step: "tls handshake", reason: e.to_string() });
        }
    };
    // Certificates are checked against the built-in web PKI roots, unless the network has a
    // pinned fingerprint for its self-signed certificate.
    let client_config = match config.tls_fingerprint.as_deref() {
        Some(text) => {
            let pin = match parse_fingerprint(text) {
                Ok(pin) => pin,
                Err(reason) => {
                    trace.step("tls failed", &reason);
                    return Err(ConnectFail { step: "tls handshake", reason });
                }
            };
            versions
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(PinnedCertificate::new(
                    Some(pin),
                    false,
                    false,
                    provider.clone(),
                )))
                .with_no_client_auth()
        }
        None if config.allow_self_signed => versions
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(PinnedCertificate::new(
                None,
                true,
                true,
                provider.clone(),
            )))
            .with_no_client_auth(),
        None => versions
            .with_root_certificates(tls_roots())
            .with_no_client_auth(),
    };
    let connector = TlsConnector::from(Arc::new(client_config));
    let domain = match ServerName::try_from(config.host.as_str()) {
        Ok(d) => d.to_owned(),
        Err(e) => {
            trace.step("tls failed", &format!("invalid server name: {e}"));
            return Err(ConnectFail {
                step: "tls handshake",
                reason: format!("invalid TLS server name: {e}"),
            });
        }
    };
    match connector.connect(domain, tcp).await {
        Ok(s) => {
            trace.step("tls handshake ok", "");
            Ok(Established::Tls(Box::new(s)))
        }
        Err(e) => {
            trace.step("tls failed", &format!("{:?}: {}", e.kind(), e));
            Err(ConnectFail { step: "tls handshake", reason: e.to_string() })
        }
    }
}

impl IrcClient {
    pub fn new(config: ConnectConfig, event_tx: mpsc::Sender<IrcEvent>) -> Self {
        let fish_network = config.network.to_lowercase();
        let own_nick = Arc::new(std::sync::Mutex::new(config.nick.clone()));
        Self {
            config,
            event_tx: Some(event_tx),
            task: None,
            writer_tx: None,
            fish_keys: Arc::new(Mutex::new(std::collections::HashMap::new())),
            fish_network: Arc::new(Mutex::new(fish_network)),
            fish_prefs: Arc::new(std::sync::Mutex::new(FishPrefs::default())),
            own_nick,
            proxy: None,
            debug_log: None,
            connect_timeout: CONNECT_TIMEOUT,
            shut_down: std::sync::atomic::AtomicBool::new(false),
            retired: std::sync::atomic::AtomicBool::new(false),
            quit_sent: std::sync::atomic::AtomicBool::new(false),
        }
    }

    /// Write the connect steps of the next `connect` to this log. The log has no secret fields.
    pub fn set_debug_log(&mut self, log: Option<Arc<DebugLog>>) {
        self.debug_log = log;
    }

    /// Use the app's FiSH switches. Call it before `connect`, so the read loop shares them.
    pub fn use_fish_prefs(&mut self, prefs: Arc<std::sync::Mutex<FishPrefs>>) {
        self.fish_prefs = prefs;
    }

    /// Replaces the 20 second limit for DNS, TCP and TLS together.
    pub fn set_connect_timeout(&mut self, timeout: Duration) {
        self.connect_timeout = timeout;
    }

    /// Route the next `connect` through a proxy. `None` means a direct connection.
    /// A separate setter (not a `ConnectConfig` field) keeps existing
    /// `ConnectConfig` struct literals compiling and the password out of any
    /// serialized or cloned config.
    pub fn set_proxy(&mut self, proxy: Option<ProxyConfig>, password: Option<String>) {
        self.proxy = proxy.map(|p| (p, password));
    }

    pub async fn set_fish_key(&self, target: &str, key: &str) {
        let mut keys = self.fish_keys.lock().await;
        keys.insert(target.to_lowercase(), key.to_string());
    }

    pub async fn get_fish_keys(&self) -> std::collections::HashMap<String, String> {
        self.fish_keys.lock().await.clone()
    }

    pub async fn get_fish_key(&self, target: &str) -> Option<String> {
        let network = self.fish_network.lock().await.clone();
        let keys = self.fish_keys.lock().await;
        find_fish_key(&keys, &self.config.network, &network, target).cloned()
    }

    pub async fn remove_fish_key(&self, target: &str) {
        self.fish_keys.lock().await.remove(&target.to_lowercase());
    }

    /// Replaces every FiSH key of this connection, e.g. with what blow.ini holds now.
    pub async fn replace_fish_keys(&self, keys: std::collections::HashMap<String, String>) {
        *self.fish_keys.lock().await = keys;
    }

    /// Stops the connection task and its writer task and closes the socket. Safe to call more
    /// than once, and after the connection has already ended.
    pub fn shutdown(&self) {
        self.shut_down.store(true, std::sync::atomic::Ordering::Release);
        if let Some(task) = &self.task {
            task.abort();
        }
    }

    /// Marks the connection as no longer current. The socket stays open until `shutdown`.
    pub fn retire(&self) {
        self.retired.store(true, std::sync::atomic::Ordering::Release);
    }

    /// Whether `retire` has been called.
    pub fn is_retired(&self) -> bool {
        self.retired.load(std::sync::atomic::Ordering::Acquire)
    }

    /// Whether `shutdown` has been called.
    pub fn is_shut_down(&self) -> bool {
        self.shut_down.load(std::sync::atomic::Ordering::Acquire)
    }

    /// Whether a QUIT line was sent on this connection.
    pub fn quit_sent(&self) -> bool {
        self.quit_sent.load(std::sync::atomic::Ordering::Acquire)
    }

    pub async fn connect(&mut self) -> Result<(), String> {
        let addr = format!("{}:{}", self.config.host, self.config.port);
        let network = self.config.network.clone();
        let event_tx = self
            .event_tx
            .take()
            .ok_or_else(|| "Connection was already started".to_string())?;
        let fish_keys = Arc::clone(&self.fish_keys);
        let fish_network = Arc::clone(&self.fish_network);
        let fish_prefs = Arc::clone(&self.fish_prefs);
        let own_nick = Arc::clone(&self.own_nick);

        // Lines waiting for the socket. A full queue means the server has stopped reading: a send
        // fails instead of the queue growing without limit.
        let (writer_tx, writer_rx) = mpsc::channel::<String>(WRITER_QUEUE_LINES);
        self.writer_tx = Some(writer_tx.clone());

        let config_clone = self.config.clone();
        let proxy = self.proxy.take();
        let limit = self.connect_timeout;
        let trace = Trace::new(self.debug_log.clone(), &network);

        let task = tokio::spawn(async move {
            trace.step(
                "start",
                &format!(
                    "host {} port {} tls {} proxy {}",
                    config_clone.host,
                    config_clone.port,
                    yes_no(config_clone.use_tls),
                    yes_no(proxy.is_some())
                ),
            );
            let step = std::sync::Mutex::new("dns");
            let outcome = tokio::time::timeout(
                limit,
                establish(&config_clone, proxy.as_ref(), &trace, &step),
            )
            .await;
            // The proxy password is not needed past this point.
            drop(proxy);
            let established = match outcome {
                Ok(Ok(e)) => e,
                Ok(Err(fail)) => {
                    let _ = event_tx.send(IrcEvent::Error {
                        network: network.clone(),
                        message: format!(
                            "Connection failed to {} at {}: {}",
                            addr, fail.step, fail.reason
                        ),
                    }).await;
                    return;
                }
                Err(_) => {
                    let at = step.lock().map(|s| *s).unwrap_or("unknown step");
                    let secs = limit.as_secs_f32();
                    trace.step(&format!("timeout at {at}"), &format!("after {secs}s"));
                    let _ = event_tx.send(IrcEvent::Error {
                        network: network.clone(),
                        message: format!(
                            "Connection failed to {} at {}: timed out after {}s",
                            addr, at, secs
                        ),
                    }).await;
                    return;
                }
            };

            match established {
                Established::Tls(tls_stream) => {
                    // Accepted by fingerprint alone: say so, and show which one.
                    if config_clone.tls_fingerprint.is_some() {
                        if let Some(fingerprint) = peer_fingerprint(&tls_stream) {
                            let _ = event_tx.send(IrcEvent::Error {
                                network: network.clone(),
                                message: format!(
                                    "Certificate accepted by its pinned fingerprint, not by a public certificate authority. SHA-256: {fingerprint}"
                                ),
                            }).await;
                        }
                    }
                    let (reader, writer) = tokio::io::split(*tls_stream);
                    run_client_loops(
                        reader,
                        writer,
                        writer_rx,
                        writer_tx,
                        config_clone,
                        event_tx,
                        fish_keys,
                        fish_network,
                        fish_prefs,
                        own_nick,
                        trace,
                    )
                    .await;
                }
                Established::Plain(tcp_stream) => {
                    if config_clone.password.is_some() || config_clone.sasl.is_some() {
                        let _ = event_tx.send(IrcEvent::Error {
                            network: network.clone(),
                            message: "Warning: TLS is off for this server, so your password is sent unencrypted.".into(),
                        }).await;
                    }
                    let (reader, writer) = tokio::io::split(tcp_stream);
                    run_client_loops(
                        reader,
                        writer,
                        writer_rx,
                        writer_tx,
                        config_clone,
                        event_tx,
                        fish_keys,
                        fish_network,
                        fish_prefs,
                        own_nick,
                        trace,
                    )
                    .await;
                }
            }
        });
        self.task = Some(task.abort_handle());

        Ok(())
    }

    pub fn nick(&self) -> &str {
        &self.config.nick
    }

    /// Our nick as the server knows it: the configured nick until 001 (or a later NICK)
    /// says otherwise.
    pub fn current_nick(&self) -> String {
        self.own_nick
            .lock()
            .map(|n| n.clone())
            .unwrap_or_else(|_| self.config.nick.clone())
    }

    /// Sends `text` to `target`, split into as many lines as needed (FiSH-encrypted when a key
    /// exists). Returns the original text for the local echo and whether it was encrypted.
    pub async fn send_privmsg(&self, target: &str, text: &str) -> Result<(String, bool), String> {
        self.send_text("PRIVMSG", target, text).await
    }

    /// Sends `text` as a NOTICE, with the same splitting and FiSH rules as `send_privmsg`.
    pub async fn send_notice(&self, target: &str, text: &str) -> Result<(String, bool), String> {
        self.send_text("NOTICE", target, text).await
    }

    async fn send_text(&self, verb: &str, target: &str, text: &str) -> Result<(String, bool), String> {
        let prefs = self.fish_prefs.lock().map(|p| p.clone()).unwrap_or_default();
        let network = self.fish_network.lock().await.clone();
        let key_owned = {
            let keys = self.fish_keys.lock().await;
            find_fish_key(&keys, &self.config.network, &network, target).cloned()
        };
        let prepared = prepare_outgoing(verb, text, key_owned.as_deref(), &prefs)
            .map_err(|_| "FiSH encryption failed; message was not sent".to_string())?;
        let lines = build_message_lines(verb, target, &prepared.wire, prepared.key.as_deref())?;

        for line in &lines {
            self.send_raw(line)?;
        }
        Ok((prepared.echo, prepared.encrypted))
    }

    /// Queue the whole submission or none of it. A FiSH recipient decrypts each
    /// PRIVMSG separately, so only plaintext submissions use IRCv3 multiline.
    pub async fn send_chat_lines(
        &self, target: &str, texts: &[String], reply: Option<&str>, multiline: Option<&str>,
    ) -> Result<Vec<(String, bool)>, String> {
        if texts.is_empty() || texts.len() > WRITER_QUEUE_LINES || target.is_empty()
            || target.contains([' ', '\r', '\n', '\0', ',']) || target.starts_with([':', '@'])
            || target.eq_ignore_ascii_case("status")
            || reply.is_some_and(|id| id.is_empty() || id.len() > 256 || id.contains([';', ' ', '\\', '\r', '\n', '\0']))
            || !matches!(multiline, None | Some("multiline" | "draft/multiline"))
        {
            return Err("Invalid chat submission".into());
        }
        let prefs = self.fish_prefs.lock().map_err(|_| "FiSH preferences unavailable")?.clone();
        let key = self.get_fish_key(target).await;
        let mut echoes = Vec::with_capacity(texts.len());
        let mut lines = Vec::new();
        for text in texts {
            if text.is_empty() || text.contains(['\r', '\n', '\0'])
                || text.encode_utf16().count() + target.encode_utf16().count() > 0x2800
            {
                return Err("Invalid or oversized chat line".into());
            }
            let prepared = prepare_outgoing("PRIVMSG", text, key.as_deref(), &prefs)
                .map_err(|_| "FiSH encryption failed; message was not sent")?;
            lines.extend(build_message_lines("PRIVMSG", target, &prepared.wire, prepared.key.as_deref())?);
            if lines.len() > WRITER_QUEUE_LINES {
                return Err("Too many lines to queue".into());
            }
            echoes.push((prepared.echo, prepared.encrypted));
        }
        let reply_tag = reply.map(|id| format!("@+draft/reply={id} ")).unwrap_or_default();
        let mut wire = Vec::new();
        if let Some(cap) = multiline.filter(|_| texts.len() > 1 && lines.len() == texts.len() && !echoes.iter().any(|e| e.1)) {
            static BATCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
            let id = BATCH.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            wire.push(wire_line(&format!("{reply_tag}BATCH +ml{id} {cap} {target}"))?);
            for line in lines {
                wire.push(wire_line(&format!("@batch=ml{id} {line}"))?);
            }
            wire.push(wire_line(&format!("BATCH -ml{id}"))?);
            // The server sends the batch back as one message, so it is shown as one.
            let whole = echoes.iter().map(|(text, _)| text.as_str()).collect::<Vec<_>>().join("\n");
            echoes = vec![(whole, false)];
        } else {
            for line in lines {
                wire.push(wire_line(&format!("{reply_tag}{line}"))?);
            }
        }
        let tx = self.writer_tx.as_ref().ok_or("Not connected")?;
        let permits = tx.try_reserve_many(wire.len()).map_err(|_| "Send queue full or disconnected")?;
        for (permit, line) in permits.zip(wire) {
            permit.send(line);
        }
        Ok(echoes)
    }

    /// Sends one IRC line. NOTICE and TOPIC go through the FiSH switches; every other line is raw.
    pub async fn send_irc_line(&self, line: &str) -> Result<(), String> {
        if let Some((verb, target, text)) = fish_command_parts(line) {
            self.send_text(verb, target, text).await?;
            Ok(())
        } else {
            self.send_raw(line)
        }
    }

    pub fn send_raw(&self, line: &str) -> Result<(), String> {
        let wire = wire_line(line)?;
        if let Some(ref tx) = self.writer_tx {
            let sent = tx.try_send(wire).map_err(|e| match e {
                mpsc::error::TrySendError::Full(_) => {
                    "Send queue is full, the server is not reading".to_string()
                }
                mpsc::error::TrySendError::Closed(_) => {
                    "Failed to send line: connection closed".to_string()
                }
            });
            if sent.is_ok() && is_quit_line(line) {
                self.quit_sent.store(true, std::sync::atomic::Ordering::Release);
            }
            sent
        } else {
            Err("Not connected".into())
        }
    }
}

/// Whether a raw line is a QUIT, the command the user sends to end the connection.
fn is_quit_line(line: &str) -> bool {
    line.split_whitespace().next().is_some_and(|cmd| cmd.eq_ignore_ascii_case("QUIT"))
}

/// Lines that may wait for the socket before a send fails.
const WRITER_QUEUE_LINES: usize = 1024;
/// Lines that go out at once before pacing starts.
const SEND_BURST: u32 = 5;
/// Time between lines once the burst is used up. Servers disconnect a client that sends faster for
/// long ("Excess Flood"); a quiet second gives one line of the burst back.
const SEND_GAP: Duration = Duration::from_secs(1);

/// When the next line may be written: the first `SEND_BURST` at once, then one per `SEND_GAP`.
struct SendPace {
    next: tokio::time::Instant,
}

impl SendPace {
    fn new(now: tokio::time::Instant) -> Self {
        Self { next: Self::floor(now) }
    }

    /// Unused time counts, but never for more than a full burst.
    fn floor(now: tokio::time::Instant) -> tokio::time::Instant {
        now.checked_sub(SEND_GAP * (SEND_BURST - 1)).unwrap_or(now)
    }

    /// The time to write the line that is ready at `now`.
    fn next(&mut self, now: tokio::time::Instant) -> tokio::time::Instant {
        let slot = self.next.max(Self::floor(now));
        self.next = slot + SEND_GAP;
        slot.max(now)
    }
}
/// Longest line we build (without CRLF): CRLF included it stays under 510 bytes.
const MAX_LINE_BODY: usize = 509 - 2;
/// Plaintext bytes per unencrypted PRIVMSG line.
const PLAIN_CHUNK: usize = 400;
/// Upper bound for plaintext bytes per encrypted line, so relayed lines (with the sender's
/// prefix added by the server) still fit.
const FISH_CHUNK: usize = 200;
/// Longest raw line read from the server; the rest of a longer line is dropped.
const MAX_READ_LINE: usize = 8 * 1024;

/// Wire length of the FiSH encoding of `n` plaintext bytes.
fn fish_encoded_len(cbc: bool, n: usize) -> usize {
    if n == 0 {
        return 0;
    }
    let blocks = (n + 7) / 8;
    if cbc {
        // "+OK *" + base64(IV + ciphertext) with padding
        5 + 4 * ((8 + blocks * 8 + 2) / 3)
    } else {
        // "+OK " + 12 characters per 8-byte block
        4 + 12 * blocks
    }
}

/// The text cut to at most `max` UTF-16 code units, at a character boundary.
fn truncate_utf16(text: &str, max: usize) -> &str {
    let mut units = 0usize;
    for (i, c) in text.char_indices() {
        units += c.len_utf16();
        if units > max {
            return &text[..i];
        }
    }
    text
}

/// The segments of a message: CRLF, a lone CR or LF, and U+FFFF end a segment, and the spaces after a
/// separator are skipped. An empty segment before a separator is kept; a trailing separator adds none.
fn segments_of(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = text;
    loop {
        let found = rest.char_indices().find(|&(_, c)| c == '\r' || c == '\n' || c == '\u{FFFF}');
        let Some((i, c)) = found else {
            out.push(rest);
            break;
        };
        out.push(&rest[..i]);
        let mut next = i + c.len_utf8();
        if c == '\r' && rest[next..].starts_with('\n') {
            next += 1;
        }
        rest = rest[next..].trim_start_matches(' ');
        if rest.is_empty() {
            break;
        }
    }
    out
}

/// Builds the complete PRIVMSG lines (no CRLF) for `text`: one per chunk, each encrypted when
/// `key` is given. Every line stays within `MAX_LINE_BODY` bytes. CR and LF in `text` end a
/// line, so text can never smuggle in extra commands.
#[cfg(test)]
fn build_privmsg_lines(target: &str, text: &str, key: Option<&str>) -> Result<Vec<String>, String> {
    build_message_lines("PRIVMSG", target, text, key)
}

/// The lines for one PRIVMSG or NOTICE: `verb` is the command, and each line is encrypted when a key exists.
fn build_message_lines(verb: &str, target: &str, text: &str, key: Option<&str>) -> Result<Vec<String>, String> {
    // The text is cut to what the handler allows for the target: 0x2800 UTF-16 code units less the target's
    // length. The cut is not wrapped; the transport split below
    // only keeps each line within 512 bytes.
    let cap = 0x2800usize.saturating_sub(target.encode_utf16().count());
    if cap == 0 {
        return Err("Target name is too long to send a message".to_string());
    }
    let text = truncate_utf16(text, cap);
    let head = format!("{verb} {target} :");
    let budget = MAX_LINE_BODY.saturating_sub(head.len());
    let cipher = key.map(FishCipher::new);
    let limit = match &cipher {
        Some(c) => (1..=FISH_CHUNK)
            .rev()
            .find(|n| fish_encoded_len(c.is_cbc(), *n) <= budget),
        None => Some(PLAIN_CHUNK.min(budget)).filter(|n| *n > 0),
    }
    .filter(|n| *n >= 4)
    .ok_or_else(|| "Target name is too long to send a message".to_string())?;

    let mut chunks: Vec<String> = Vec::new();
    for segment in segments_of(text) {
        if segment.is_empty() {
            chunks.push(String::new());
        } else {
            chunks.extend(split_text(segment, limit));
        }
    }
    if chunks.is_empty() {
        chunks.push(String::new());
    }

    let mut lines = Vec::with_capacity(chunks.len());
    for chunk in &chunks {
        let wire = match &cipher {
            Some(c) => c
                .encrypt(chunk)
                .map_err(|_| "FiSH encryption failed; message was not sent".to_string())?,
            None => chunk.clone(),
        };
        lines.push(format!("{}{}", head, wire));
    }
    Ok(lines)
}

/// Reads one line from `reader` into `buf` (reused between calls) and decodes it as UTF-8 with a
/// Windows-1252 fallback. At most `MAX_READ_LINE` bytes of a line are kept; the rest of a longer
/// line is read and dropped. Returns `Ok(None)` at end of stream.
async fn read_line_capped<R>(reader: &mut R, buf: &mut Vec<u8>) -> std::io::Result<Option<String>>
where
    R: AsyncBufRead + Unpin,
{
    buf.clear();
    let mut seen_any = false;
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            break;
        }
        seen_any = true;
        let (used, done) = match available.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (available.len(), false),
        };
        let room = MAX_READ_LINE.saturating_sub(buf.len());
        buf.extend_from_slice(&available[..used.min(room)]);
        reader.consume(used);
        if done {
            break;
        }
    }
    if !seen_any {
        return Ok(None);
    }
    while matches!(buf.last(), Some(b'\n' | b'\r')) {
        buf.pop();
    }
    Ok(Some(ansi_to_irc(&decode_lossy(buf))))
}

/// `read_line_capped`, but a silent peer gets a PING after `idle` and `TimedOut` is returned when
/// nothing comes within `wait` after it. The read is pinned, not restarted, so a line that has
/// partly arrived is not lost.
async fn read_line_or_ping<R>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    ping: &mpsc::Sender<String>,
    idle: Duration,
    wait: Duration,
) -> std::io::Result<Option<String>>
where
    R: AsyncBufRead + Unpin,
{
    let mut read = std::pin::pin!(read_line_capped(reader, buf));
    if let Ok(line) = tokio::time::timeout(idle, read.as_mut()).await {
        return line;
    }
    let _ = ping.try_send("PING :ferric\r\n".to_string());
    match tokio::time::timeout(wait, read).await {
        Ok(line) => line,
        Err(_) => Err(std::io::ErrorKind::TimedOut.into()),
    }
}

impl Drop for IrcClient {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Events go out with `send().await`: a full queue pauses the reading, so TCP slows the server down
/// and no line is lost. Never hold a lock across such a send, the receiving side may need it.
async fn run_client_loops<R, W>(
    reader: R,
    mut writer: W,
    mut writer_rx: mpsc::Receiver<String>,
    writer_tx: mpsc::Sender<String>,
    config: ConnectConfig,
    event_tx: mpsc::Sender<IrcEvent>,
    fish_keys: Arc<Mutex<std::collections::HashMap<String, String>>>,
    fish_network: Arc<Mutex<String>>,
    fish_prefs: Arc<std::sync::Mutex<FishPrefs>>,
    own_nick: Arc<std::sync::Mutex<String>>,
    trace: Trace,
) where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
    W: tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let network = config.network.clone();
    // The message of the day of this connection has ended (376, or 422 for none).
    let mut motd_done = false;

    // Writer task. The guard aborts it when this function returns or is aborted, so it does not
    // wait on a channel that the client object may keep open, and the socket is released.
    // PONG goes ahead of the paced queue: behind a long paste it would arrive too late and the
    // server would drop us for a ping timeout.
    let (urgent_tx, mut urgent_rx) = mpsc::channel::<String>(8);
    let _writer_guard = AbortOnDrop(tokio::spawn(async move {
        let mut pace = SendPace::new(tokio::time::Instant::now());
        // The next queued line and the time its slot opens.
        let mut pending: Option<(String, tokio::time::Instant)> = None;
        loop {
            let line = match &pending {
                None => tokio::select! {
                    biased;
                    Some(line) = urgent_rx.recv() => line,
                    line = writer_rx.recv() => {
                        let Some(line) = line else { break };
                        pending = Some((line, pace.next(tokio::time::Instant::now())));
                        continue;
                    }
                },
                Some((_, at)) => tokio::select! {
                    biased;
                    Some(line) = urgent_rx.recv() => line,
                    () = tokio::time::sleep_until(*at) => match pending.take() {
                        Some((line, _)) => line,
                        None => continue,
                    },
                },
            };
            if writer.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            let _ = writer.flush().await;
        }
    }));

    // Initial registration
    if let Some(ref pass) = config.password {
        let _ = writer_tx.try_send(format!("PASS {}\r\n", pass));
    }
    // Capability negotiation starts before NICK and USER: the server holds registration until CAP END.
    let _ = writer_tx.try_send("CAP LS 302\r\n".to_string());
    let _ = writer_tx.try_send(format!("NICK {}\r\n", config.nick));
    let _ = writer_tx.try_send(format!(
        "USER {} 0 * :{}\r\n",
        config.username, config.realname
    ));
    trace.step(
        "registration sent",
        if config.password.is_some() { "PASS NICK USER" } else { "NICK USER" },
    );

    let mut reader = BufReader::new(reader);
    let mut line_buf: Vec<u8> = Vec::with_capacity(1024);
    // CHANTYPES from 005; decides whether a PRIVMSG target is a channel.
    let mut chantypes: Option<String> = None;
    // Nick refusals (433) before registration: how many alternates were tried, and whether 001 came.
    let mut nick_attempt: u32 = 0;
    let mut registered = false;
    // IRCv3 capability negotiation and SASL: what the server offers, what is enabled, and progress.
    let mut cap_offered: std::collections::HashSet<String> = Default::default();
    let mut cap_enabled: std::collections::HashSet<String> = Default::default();
    let mut avatar_subscribed = false;
    let mut metadata_max_subs: Option<usize> = None;
    let mut active_batches: HashMap<String, ActiveBatch> = HashMap::new();
    let mut cap_ended = false;
    let mut sasl_active = false;
    // Between 311 and 318: a 301 inside it belongs to the WHOIS, not to a message we sent.
    let mut whois_open = false;

    let mut end_reason = "closed by remote".to_string();
    let mut first_line = true;
    loop {
        let line = match read_line_or_ping(&mut reader, &mut line_buf, &urgent_tx, PING_AFTER, PING_TIMEOUT).await {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {
                end_reason = "no answer from the server".to_string();
                break;
            }
            Err(e) => {
                end_reason = format!("read error {:?}", e.kind());
                break;
            }
        };
        if first_line {
            first_line = false;
            trace.step("first line received", "");
        }

        if let Some(msg) = IrcMessage::parse(&line) {
            // The state reads the nick (001) and the server's capabilities (005) from these two only.
            if msg.command == "001" || msg.command == "005" {
                let _ = event_tx.send(IrcEvent::Raw {
                    network: network.clone(),
                    raw: line.clone(),
                }).await;
            }
            let skip_motd_line = config.skip_motd && !motd_done && matches!(msg.command.as_str(), "372" | "375" | "376");
            if matches!(msg.command.as_str(), "376" | "422") {
                motd_done = true;
            }
            let batch_id = msg.tags.get("batch").cloned();
            if msg.command == "BATCH" {
                if let Some(p0) = msg.params.first() {
                    if let Some(id) = p0.strip_prefix('+') {
                        if !id.is_empty() && active_batches.len() < 32 {
                            let kind = msg.params.get(1).map(|s| s.as_str()).unwrap_or("");
                            if kind.eq_ignore_ascii_case("chathistory") {
                                let target = msg.params.get(2).cloned().unwrap_or_default();
                                let end_of_history = msg.tags.contains_key("draft/chathistory-end")
                                    || msg.tags.contains_key("chathistory-end");
                                active_batches.insert(
                                    id.to_string(),
                                    ActiveBatch::Chathistory { target, end_of_history, items: Vec::new() },
                                );
                            } else if kind.eq_ignore_ascii_case("draft/chathistory-targets") {
                                active_batches.insert(
                                    id.to_string(),
                                    ActiveBatch::ChathistoryTargets { targets: Vec::new() },
                                );
                            } else if kind.eq_ignore_ascii_case("draft/multiline") || kind.eq_ignore_ascii_case("multiline") {
                                let now = now_unix_ms();
                                let ts = msg.tags.get("time").and_then(|t| parse_server_time(t)).unwrap_or(now);
                                active_batches.insert(
                                    id.to_string(),
                                    ActiveBatch::Multiline {
                                        target: msg.params.get(2).cloned().unwrap_or_default(),
                                        sender: msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default(),
                                        sender_host: msg.prefix.as_ref().and_then(|p| p.host.clone()),
                                        sender_address: msg.prefix.as_ref().and_then(address_of),
                                        timestamp: ts,
                                        msgid: msg.tags.get("msgid").filter(|s| !s.is_empty()).cloned(),
                                        reply_to: msg.tags.get("+draft/reply").or_else(|| msg.tags.get("+reply")).filter(|s| !s.is_empty()).cloned(),
                                        is_bot: msg.tags.contains_key("bot"),
                                        is_oper: msg.tags.contains_key("oper") || msg.tags.contains_key("draft/oper-tag"),
                                        is_notice: false,
                                        lines: Vec::new(),
                                        parent_batch: batch_id.filter(|pid| active_batches.contains_key(pid)),
                                    },
                                );
                            }
                        }
                        continue;
                    } else if let Some(id) = p0.strip_prefix('-') {
                        if let Some(batch) = active_batches.remove(id) {
                            match batch {
                                ActiveBatch::Chathistory { target, end_of_history, items } => {
                                    if !target.is_empty() {
                                        let _ = event_tx.send(IrcEvent::HistoryBatch {
                                            network: network.clone(),
                                            target,
                                            items,
                                            end_of_history,
                                        }).await;
                                    }
                                }
                                ActiveBatch::ChathistoryTargets { targets } => {
                                    let _ = event_tx.send(IrcEvent::HistoryTargets {
                                        network: network.clone(),
                                        targets,
                                    }).await;
                                }
                                ActiveBatch::Multiline {
                                    target, sender, sender_host, sender_address, timestamp,
                                    msgid, reply_to, is_bot, is_oper, is_notice, lines, parent_batch,
                                } => {
                                    if !target.is_empty() && !lines.is_empty() {
                                        let lines = join_concat_lines(lines);
                                        let prefs = fish_prefs.lock().map(|p| p.clone()).unwrap_or_default();
                                        let own = own_nick.lock().map(|n| n.clone()).unwrap_or_default();
                                        let key = if prefs.process_incoming && lines.iter().any(|l| might_be_fish(l)) {
                                            resolve_fish_key(&fish_keys, &fish_network, &config.network, &target, &sender, &own, chantypes.as_deref()).await
                                        } else {
                                            None
                                        };
                                        let (display_text, is_encrypted, is_action) = reveal_multiline(&lines, key.as_deref(), &prefs);
                                        if let Some(ActiveBatch::Chathistory { items, .. }) = parent_batch.as_ref().and_then(|pid| active_batches.get_mut(pid)) {
                                            if items.len() < 2000 {
                                                items.push(HistoryItem {
                                                    sender, target, text: display_text, is_notice, is_action, is_encrypted,
                                                    timestamp, sender_host, msgid, reply_to, is_bot, is_oper,
                                                    reactions: BTreeMap::new(), redacted: false, redact_reason: None,
                                                });
                                            }
                                        } else {
                                            let own_echo = is_own_echo(cap_enabled.contains("echo-message"), &sender, &own);
                                            if own_echo {
                                                if let Some(id) = msgid {
                                                    let _ = event_tx.send(IrcEvent::EchoMsgId {
                                                        network: network.clone(), target, text: display_text, msgid: id, timestamp,
                                                    }).await;
                                                }
                                            } else {
                                                if is_oper && !sender.is_empty() {
                                                    let _ = event_tx.send(IrcEvent::UserOper {
                                                        network: network.clone(), nick: sender.clone(), is_oper: true,
                                                    }).await;
                                                }
                                                let _ = event_tx.send(IrcEvent::Message {
                                                    network: network.clone(), target, sender, text: display_text,
                                                    spans: Vec::new(), is_notice, is_action, is_encrypted,
                                                    timestamp, sender_host, sender_address, msgid, reply_to, is_bot,
                                                }).await;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        continue;
                    }
                }
            }
            if let Some(ref bid) = batch_id {
                if let Some(batch) = active_batches.get_mut(bid) {
                    match batch {
                        ActiveBatch::Multiline { sender, sender_host, sender_address, timestamp, msgid, reply_to, is_bot, is_oper, is_notice, lines, .. } => {
                            if matches!(msg.command.as_str(), "PRIVMSG" | "NOTICE") && lines.len() < 200 {
                                if sender.is_empty() {
                                    *sender = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
                                    *sender_host = msg.prefix.as_ref().and_then(|p| p.host.clone());
                                    *sender_address = msg.prefix.as_ref().and_then(address_of);
                                }
                                if msgid.is_none() {
                                    *msgid = msg.tags.get("msgid").filter(|s| !s.is_empty()).cloned();
                                }
                                if reply_to.is_none() {
                                    *reply_to = msg.tags.get("+draft/reply").or_else(|| msg.tags.get("+reply")).filter(|s| !s.is_empty()).cloned();
                                }
                                if let Some(ts) = msg.tags.get("time").and_then(|t| parse_server_time(t)) {
                                    *timestamp = ts;
                                }
                                *is_bot |= msg.tags.contains_key("bot");
                                *is_oper |= msg.tags.contains_key("oper") || msg.tags.contains_key("draft/oper-tag");
                                *is_notice |= msg.command == "NOTICE";
                                let concat = msg.tags.contains_key("draft/multiline-concat") || msg.tags.contains_key("multiline-concat");
                                lines.push((msg.params.get(1).cloned().unwrap_or_default(), concat));
                            }
                            continue;
                        }
                        ActiveBatch::ChathistoryTargets { targets } => {
                            if msg.command == "CHATHISTORY" && targets.len() < 500 {
                                // `CHATHISTORY [TARGETS] <target> [timestamp=]<ts>`
                                let offset = usize::from(msg.params.first().is_some_and(|p| p.eq_ignore_ascii_case("TARGETS")));
                                if let (Some(t), Some(raw_ts)) = (msg.params.get(offset), msg.params.get(offset + 1)) {
                                    let ts = parse_server_time(raw_ts.strip_prefix("timestamp=").unwrap_or(raw_ts)).unwrap_or(0);
                                    if !t.is_empty() {
                                        targets.push((t.clone(), ts));
                                    }
                                }
                            }
                            continue;
                        }
                        ActiveBatch::Chathistory { target: batch_target, items, .. } => {
                            let own = own_nick.lock().map(|n| n.clone()).unwrap_or_default();
                            match msg.command.as_str() {
                                "PRIVMSG" | "NOTICE" if items.len() < 2000 => {
                                    if let Some(item) = decode_history_chat_line(
                                        &msg, batch_target, &own, chantypes.as_deref(),
                                        &fish_prefs, &fish_keys, &fish_network, &config.network,
                                    ).await {
                                        items.push(item);
                                    }
                                }
                                "TAGMSG" => {
                                    let sender = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
                                    let reply_to = msg.tags.get("+draft/reply").or_else(|| msg.tags.get("+reply")).filter(|s| !s.is_empty());
                                    if !sender.is_empty() {
                                        if let (Some(emoji), Some(rid)) = (msg.tags.get("+react").or_else(|| msg.tags.get("+draft/react")), reply_to) {
                                            if !emoji.is_empty() {
                                                if let Some(item) = items.iter_mut().rev().find(|m| m.msgid.as_deref() == Some(rid.as_str())) {
                                                    let users = item.reactions.entry(emoji.clone()).or_default();
                                                    if !users.iter().any(|u| u.eq_ignore_ascii_case(&sender)) {
                                                        users.push(sender);
                                                    }
                                                } else {
                                                    let _ = event_tx.send(IrcEvent::Reaction {
                                                        network: network.clone(),
                                                        target: msg.params.first().cloned().unwrap_or_else(|| batch_target.clone()),
                                                        nick: sender,
                                                        emoji: emoji.clone(),
                                                        reply_to: rid.clone(),
                                                        timestamp: msg.tags.get("time").and_then(|t| parse_server_time(t)).unwrap_or_else(now_unix_ms),
                                                    }).await;
                                                }
                                            }
                                        } else if let (Some(emoji), Some(rid)) = (msg.tags.get("+unreact").or_else(|| msg.tags.get("+draft/unreact")), reply_to) {
                                            if !emoji.is_empty() {
                                                if let Some(item) = items.iter_mut().rev().find(|m| m.msgid.as_deref() == Some(rid.as_str())) {
                                                    if let Some(users) = item.reactions.get_mut(emoji) {
                                                        users.retain(|u| !u.eq_ignore_ascii_case(&sender));
                                                        if users.is_empty() { item.reactions.remove(emoji); }
                                                    }
                                                } else {
                                                    let _ = event_tx.send(IrcEvent::ReactionRemove {
                                                        network: network.clone(),
                                                        target: msg.params.first().cloned().unwrap_or_else(|| batch_target.clone()),
                                                        nick: sender,
                                                        emoji: emoji.clone(),
                                                        reply_to: rid.clone(),
                                                    }).await;
                                                }
                                            }
                                        }
                                    }
                                }
                                "REDACT" => {
                                    if let (Some(t), Some(mid)) = (msg.params.first(), msg.params.get(1)) {
                                        let reason = msg.params.get(2).filter(|s| !s.is_empty()).cloned();
                                        if let Some(item) = items.iter_mut().rev().find(|m| m.msgid.as_deref() == Some(mid.as_str())) {
                                            item.redacted = true;
                                            item.redact_reason = reason;
                                        } else {
                                            let _ = event_tx.send(IrcEvent::Redacted {
                                                network: network.clone(),
                                                target: t.clone(),
                                                msgid: mid.clone(),
                                                sender: msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default(),
                                                reason,
                                            }).await;
                                        }
                                    }
                                }
                                "JOIN" | "PART" | "QUIT" | "TOPIC" | "MODE" | "NICK" if items.len() < 2000 => {
                                    let nick = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
                                    let ts = msg.tags.get("time").and_then(|t| parse_server_time(t)).unwrap_or_else(now_unix_ms);
                                    let msgid = msg.tags.get("msgid").filter(|s| !s.is_empty()).cloned();
                                    let text = match msg.command.as_str() {
                                        "JOIN" => format!("* {nick} joined"),
                                        "PART" => match msg.params.get(1).filter(|s| !s.is_empty()) {
                                            Some(r) => format!("* {nick} left ({r})"),
                                            None => format!("* {nick} left"),
                                        },
                                        "QUIT" => match msg.params.first().filter(|s| !s.is_empty()) {
                                            Some(r) => format!("* {nick} quit ({r})"),
                                            None => format!("* {nick} quit"),
                                        },
                                        "TOPIC" => format!("* {nick} changed topic: {}", msg.params.get(1).cloned().unwrap_or_default()),
                                        "MODE" => format!("* {nick} sets mode {}", msg.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ")),
                                        "NICK" => format!("* {nick} is now known as {}", msg.params.first().cloned().unwrap_or_default()),
                                        _ => String::new(),
                                    };
                                    if !text.is_empty() {
                                        items.push(HistoryItem {
                                            sender: "*".into(), target: batch_target.clone(), text,
                                            is_notice: true, is_action: false, is_encrypted: false,
                                            timestamp: ts, sender_host: None, msgid, reply_to: None,
                                            is_bot: false, is_oper: false,
                                            reactions: BTreeMap::new(), redacted: false, redact_reason: None,
                                        });
                                    }
                                }
                                _ => {}
                            }
                            continue;
                        }
                    }
                }
            }
            match msg.command.as_str() {
                "METADATA" | "761" | "766" if avatar_subscribed => {
                    for event in metadata_events(&network, &msg) {
                        let _ = event_tx.send(event).await;
                    }
                }
                "760" => {
                    for event in metadata_events(&network, &msg) {
                        let _ = event_tx.send(event).await;
                    }
                }
                "PING" => {
                    let daemon = msg.params.first().cloned().unwrap_or_default();
                    // try_send: waiting for room here could stall the reader behind a full queue.
                    if let Ok(line) = wire_line(&format!("PONG :{daemon}")) {
                        let _ = urgent_tx.try_send(line);
                    }
                }
                "CAP" => {
                    // IRCv3 capability negotiation. Params: our nick (or "*"), the subcommand, an
                    // optional "*" when more lines follow, and the list.
                    let sub = msg.params.get(1).map(|s| s.to_ascii_uppercase()).unwrap_or_default();
                    let list = msg.params.last().cloned().unwrap_or_default();
                    let names: Vec<String> = list
                        .split_whitespace()
                        .map(|c| c.split('=').next().unwrap_or("").to_string())
                        .collect();
                    let want_sasl = config.sasl.is_some();
                    match sub.as_str() {
                        "LS" | "NEW" => {
                            cap_offered.extend(names.iter().cloned());
                            for tok in list.split_whitespace() {
                                if let Some((name, val)) = tok.split_once('=') {
                                    if name.starts_with("draft/metadata") {
                                        for kv in val.split(',') {
                                            if let Some(n) = kv.strip_prefix("max-subs=").and_then(|s| s.parse::<usize>().ok()) {
                                                metadata_max_subs = Some(n);
                                            }
                                        }
                                    }
                                }
                            }
                            let more = sub == "LS" && msg.params.len() >= 4 && msg.params[2] == "*";
                            if !more {
                                let request = capabilities_to_request(&cap_offered, &cap_enabled, want_sasl);
                                if !request.is_empty() {
                                    if let Ok(line) = wire_line(&format!("CAP REQ :{}", request.join(" "))) {
                                        let _ = writer_tx.try_send(line);
                                    }
                                } else if !cap_ended {
                                    if let Ok(line) = wire_line("CAP END") {
                                        let _ = writer_tx.try_send(line);
                                    }
                                    cap_ended = true;
                                }
                            }
                        }
                        "ACK" => {
                            cap_enabled.extend(names.iter().cloned());
                            let _ = event_tx.send(IrcEvent::Capabilities {
                                network: network.clone(),
                                caps: cap_enabled.iter().cloned().collect(),
                            }).await;
                            if !registered && cap_enabled.contains("sasl") && config.sasl.is_some() {
                                sasl_active = true;
                                if let Ok(line) = wire_line("AUTHENTICATE PLAIN") {
                                    let _ = writer_tx.try_send(line);
                                }
                            } else if !cap_ended {
                                if let Ok(line) = wire_line("CAP END") {
                                    let _ = writer_tx.try_send(line);
                                }
                                cap_ended = true;
                            }
                        }
                        "NAK" => {
                            if !cap_ended {
                                if let Ok(line) = wire_line("CAP END") {
                                    let _ = writer_tx.try_send(line);
                                }
                                cap_ended = true;
                            }
                        }
                        "DEL" => {
                            for name in &names {
                                cap_enabled.remove(name);
                                cap_offered.remove(name);
                            }
                            let _ = event_tx.send(IrcEvent::Capabilities {
                                network: network.clone(),
                                caps: cap_enabled.iter().cloned().collect(),
                            }).await;
                        }
                        "LIST" => {
                            let text = if list.is_empty() {
                                "CAP LIST: (none)".to_string()
                            } else {
                                format!("CAP LIST: {list}")
                            };
                            let _ = event_tx.send(status_notice(&network, text)).await;
                        }
                        _ => {}
                    }
                }
                "AUTHENTICATE" => {
                    // SASL PLAIN: the server asks for the payload with "+", and the client sends it.
                    if sasl_active && msg.params.first().map(String::as_str) == Some("+") {
                        if let Some(acc) = config.sasl.as_ref() {
                            let payload = base64_encode(format!("\0{}\0{}", acc.account, acc.password).as_bytes());
                            for line in sasl_chunks(&payload) {
                                if let Ok(wire) = wire_line(&format!("AUTHENTICATE {line}")) {
                                    let _ = writer_tx.try_send(wire);
                                }
                            }
                        }
                    }
                }
                "903" => {
                    // RPL_SASLSUCCESS: registration goes on.
                    sasl_active = false;
                    if !cap_ended {
                        if let Ok(line) = wire_line("CAP END") {
                            let _ = writer_tx.try_send(line);
                        }
                        cap_ended = true;
                    }
                }
                "904" | "905" | "906" | "907" => {
                    // SASL failed, was aborted, or is already done. Registration goes on without it.
                    sasl_active = false;
                    let text = format!("SASL: {}", error_text(&msg));
                    let _ = event_tx.send(status_notice(&network, text)).await;
                    if !cap_ended {
                        if let Ok(line) = wire_line("CAP END") {
                            let _ = writer_tx.try_send(line);
                        }
                        cap_ended = true;
                    }
                }
                "352" => {
                    // RPL_WHOREPLY: one line per user of a WHO request, in the status window.
                    let text = who_line(&msg).unwrap_or_else(|| error_text(&msg));
                    let _ = event_tx.send(status_notice(&network, text)).await;
                }
                "354" | "315" => {
                    // WHOX reply and end of a WHO list: shown as the server sent them.
                    let _ = event_tx.send(status_notice(&network, error_text(&msg))).await;
                }
                "INVITE" if invite_for_us(&msg.params, &own_nick.lock().map(|n| n.clone()).unwrap_or_default()) => {
                    // An invite for us; invite-notify lines about others stay status lines below.
                    let by = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_else(|| "*".into());
                    let _ = event_tx.send(IrcEvent::Invite {
                        network: network.clone(),
                        channel: msg.params[1].clone(),
                        by,
                    }).await;
                }
                "AWAY" | "ACCOUNT" | "CHGHOST" | "SETNAME" | "INVITE" => {
                    // IRCv3 notifications about other users (away-notify, account-notify, chghost,
                    // setname, invite-notify), shown in the status window and synced to user state.
                    let who = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_else(|| "*".into());
                    match msg.command.as_str() {
                        "CHGHOST" => {
                            if let (Some(user), Some(host)) = (msg.params.first(), msg.params.get(1)) {
                                let _ = event_tx.send(IrcEvent::ChgHost {
                                    network: network.clone(),
                                    nick: who.clone(),
                                    user: user.clone(),
                                    host: host.clone(),
                                }).await;
                            }
                        }
                        "AWAY" => {
                            let away = msg.params.first().filter(|s| !s.is_empty()).cloned();
                            let _ = event_tx.send(IrcEvent::UserAway {
                                network: network.clone(),
                                nick: who.clone(),
                                away,
                            }).await;
                        }
                        "ACCOUNT" => {
                            let account = msg.params.first().filter(|s| !s.is_empty() && *s != "*").cloned();
                            let _ = event_tx.send(IrcEvent::UserAccount {
                                network: network.clone(),
                                nick: who.clone(),
                                account,
                            }).await;
                        }
                        "SETNAME" => {
                            if let Some(realname) = msg.params.first() {
                                let _ = event_tx.send(IrcEvent::UserRealname {
                                    network: network.clone(),
                                    nick: who.clone(),
                                    realname: realname.clone(),
                                }).await;
                            }
                        }
                        _ => {}
                    }
                    let text = capability_notice(&msg.command, &who, &msg.params);
                    let _ = event_tx.send(status_notice(&network, text)).await;
                }
                "473" => {
                    // ERR_INVITEONLYCHAN: we are not in the channel any more, so its buffer leaves the
                    // channel list (its log stays). The reply is shown in the status window as well.
                    if let Some(ev) = join_refused_event(&network, &msg.params) {
                        let _ = event_tx.send(ev).await;
                    }
                    let _ = event_tx.send(status_notice(&network, error_text(&msg))).await;
                }
                "401" | "403" | "404" | "442" | "471" | "472" | "474" | "475" | "476" | "477" | "478" | "479" | "480" | "481" | "482" => {
                    // Error replies about a nick, a channel or a command, shown in the status window.
                    let _ = event_tx.send(status_notice(&network, error_text(&msg))).await;
                }
                "433" => {
                    // ERR_NICKNAMEINUSE. Before registration the refused nick is replaced by the next
                    // alternate, so the connection can finish. After it, the error is shown in status.
                    let refused = msg.params.last().cloned().unwrap_or_else(|| "Nickname is already in use".into());
                    if !registered && nick_attempt < MAX_NICK_ATTEMPTS {
                        let candidate = nick_candidate(&config.nick, config.altnick.as_deref(), nick_attempt);
                        nick_attempt += 1;
                        if let Ok(line) = wire_line(&format!("NICK {candidate}")) {
                            let _ = writer_tx.try_send(line);
                        }
                    } else {
                        let text = if registered {
                            refused
                        } else {
                            "All alternative nicknames are in use. Choose one with /nick.".to_string()
                        };
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                        let _ = event_tx.send(IrcEvent::Message {
                            sender_address: None,
                            network: network.clone(),
                            target: "status".into(),
                            sender: "*".into(),
                            spans: Vec::new(),
                            text,
                            is_notice: true,
                            is_action: false,
                            is_encrypted: false,
                            timestamp: now,
                            sender_host: None,
                            msgid: None,
                            reply_to: None,
                            is_bot: false,
                        }).await;
                    }
                }
                "001" => {
                    // RPL_WELCOME
                    registered = true;
                    trace.step("001 received", "");
                    // The first parameter is the nick the server gave us.
                    if let Some(nick) = msg.params.first().filter(|n| !n.is_empty() && *n != "*") {
                        if let Ok(mut own) = own_nick.lock() {
                            *own = nick.clone();
                        }
                    }
                    let _ = event_tx.send(IrcEvent::Connected {
                        network: network.clone(),
                        server: config.host.clone(),
                    }).await;
                    if let Some(welcome_text) = msg.params.get(1) {
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                        let _ = event_tx.send(IrcEvent::Message {
                            sender_address: None,
                            network: network.clone(),
                            target: "status".into(),
                            sender: "*".into(),
                            text: welcome_text.clone(),
                            spans: Vec::new(),
                            is_notice: true,
                            is_action: false,
                            is_encrypted: false,
                            timestamp: now,
                            sender_host: None,
                            msgid: None,
                            reply_to: None,
                            is_bot: false,
                        }).await;
                    }
                }
                "301" | "307" | "310" | "311" | "312" | "313" | "317" | "319" | "320" | "330" | "338" | "378" | "379" | "569" | "671" => {
                    // WHOIS answers. The state puts them in the status window unless an option
                    // routes them; the address book reads them there.
                    if msg.command == "311" {
                        whois_open = true;
                    }
                    if let Some(text) = whois_line(&msg) {
                        let _ = event_tx.send(IrcEvent::Whois {
                            network: network.clone(),
                            nick: msg.params.get(1).cloned().unwrap_or_default(),
                            text,
                            away_reply: msg.command == "301" && !whois_open,
                        }).await;
                    }
                }
                "305" | "306" => {
                    let text = msg.params.last().cloned().unwrap_or_default();
                    let own = own_nick.lock().ok().map(|n| n.clone()).unwrap_or_default();
                    if !own.is_empty() {
                        let away = (msg.command == "306").then(|| "*".to_string());
                        let _ = event_tx.send(IrcEvent::UserAway {
                            network: network.clone(),
                            nick: own,
                            away,
                        }).await;
                    }
                    if !text.is_empty() {
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                        let _ = event_tx.send(IrcEvent::Message {
                            sender_address: None,
                            network: network.clone(),
                            target: "status".into(),
                            sender: "*".into(),
                            spans: Vec::new(),
                            text,
                            is_notice: true,
                            is_action: false,
                            is_encrypted: false,
                            timestamp: now,
                            sender_host: None,
                            msgid: None,
                            reply_to: None,
                            is_bot: false,
                        }).await;
                    }
                }
                "318" => {
                    // End of WHOIS: not shown, as before.
                    whois_open = false;
                }
                "005" => {
                    if let Some(types) = msg.params.iter().skip(1).find_map(|param| {
                        let (key, value) = param.split_once('=')?;
                        (key.eq_ignore_ascii_case("CHANTYPES") && !value.is_empty() && value.len() <= 32)
                            .then(|| value.to_string())
                    }) {
                        chantypes = Some(types);
                    }
                    if let Some(name) = msg.params.iter().skip(1).find_map(|param| {
                        let (key, value) = param.split_once('=')?;
                        (key.eq_ignore_ascii_case("NETWORK") && !value.is_empty())
                            .then_some(value.to_lowercase())
                    }) {
                        *fish_network.lock().await = name;
                    }
                    let text = msg.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                    let _ = event_tx.send(IrcEvent::Message {
                            sender_address: None,
                        network: network.clone(),
                        target: "status".into(),
                        sender: "*".into(),
                        text: text.clone(),
                        spans: Vec::new(),
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        timestamp: now,
                        sender_host: None,
                        msgid: None,
                        reply_to: None,
                        is_bot: false,
                    }).await;
                }
                // The first message of the day, the one sent while connecting, is left out on request.
                // A /motd asked for later is shown.
                "372" | "375" | "376" if skip_motd_line => {}
                "002" | "003" | "004" | "251" | "252" | "253" | "254" | "255" | "265" | "266" | "372" | "375" | "376" => {
                    let text = msg.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                    let _ = event_tx.send(IrcEvent::Message {
                            sender_address: None,
                        network: network.clone(),
                        target: "status".into(),
                        sender: "*".into(),
                        text: text.clone(),
                        spans: Vec::new(),
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        timestamp: now,
                        sender_host: None,
                        msgid: None,
                        reply_to: None,
                        is_bot: false,
                    }).await;
                }
                cmd if cmd.starts_with('4') || cmd.starts_with('5') => {
                    let err_text = msg.params.join(" ");
                    let _ = event_tx.send(IrcEvent::Error {
                        network: network.clone(),
                        message: err_text,
                    }).await;
                }
                "PRIVMSG" | "NOTICE" => {
                    if let Some(raw_target) = msg.params.first() {
                        let own = own_nick.lock().map(|n| n.clone()).unwrap_or_default();
                        let decoded = decode_live_chat_line(
                            &msg, raw_target, &own, chantypes.as_deref(),
                            &fish_prefs, &fish_keys, &fish_network, &config.network,
                        ).await;
                        let own_echo = is_own_echo(cap_enabled.contains("echo-message"), &decoded.sender, &own);
                        if own_echo {
                            if decoded.msgid.is_some() || msg.tags.contains_key("time") {
                                let _ = event_tx.send(IrcEvent::EchoMsgId {
                                    network: network.clone(),
                                    target: decoded.target,
                                    text: decoded.text,
                                    msgid: decoded.msgid.unwrap_or_default(),
                                    timestamp: decoded.timestamp,
                                }).await;
                            }
                        } else {
                            if decoded.is_oper && !decoded.sender.is_empty() {
                                let _ = event_tx.send(IrcEvent::UserOper {
                                    network: network.clone(),
                                    nick: decoded.sender.clone(),
                                    is_oper: true,
                                }).await;
                            }
                            let _ = event_tx.send(IrcEvent::Message {
                                network: network.clone(),
                                target: decoded.target,
                                sender: decoded.sender,
                                text: decoded.text,
                                spans: Vec::new(),
                                is_notice: decoded.is_notice,
                                is_action: decoded.is_action,
                                is_encrypted: decoded.is_encrypted,
                                timestamp: decoded.timestamp,
                                sender_host: decoded.sender_host,
                                sender_address: decoded.sender_address,
                                msgid: decoded.msgid,
                                reply_to: decoded.reply_to,
                                is_bot: decoded.is_bot,
                            }).await;
                        }
                    }
                }
                "TAGMSG" => {
                    if let Some(raw_target) = msg.params.first() {
                        let sender = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
                        if !sender.is_empty() {
                            let own = own_nick.lock().map(|n| n.clone()).unwrap_or_default();
                            let own_echo = is_own_echo(cap_enabled.contains("echo-message"), &sender, &own);
                            if !own_echo {
                                let target = raw_target.clone();
                                let now = msg.tags.get("time").and_then(|t| parse_server_time(t)).unwrap_or_else(now_unix_ms);
                                if let Some(status) = msg
                                    .tags
                                    .get("+typing")
                                    .or_else(|| msg.tags.get("+draft/typing"))
                                {
                                    let _ = event_tx.send(IrcEvent::Typing {
                                        network: network.clone(),
                                        target: target.clone(),
                                        nick: sender.clone(),
                                        status: status.clone(),
                                        timestamp: now,
                                    }).await;
                                }
                                let reply_to = msg.tags.get("+draft/reply").or_else(|| msg.tags.get("+reply")).filter(|s| !s.is_empty());
                                if let (Some(emoji), Some(rid)) = (
                                    msg.tags.get("+react").or_else(|| msg.tags.get("+draft/react")),
                                    reply_to,
                                ) {
                                    if !emoji.is_empty() {
                                        let _ = event_tx.send(IrcEvent::Reaction {
                                            network: network.clone(),
                                            target: target.clone(),
                                            nick: sender.clone(),
                                            emoji: emoji.clone(),
                                            reply_to: rid.clone(),
                                            timestamp: now,
                                        }).await;
                                    }
                                }
                                if let (Some(emoji), Some(rid)) = (
                                    msg.tags.get("+unreact").or_else(|| msg.tags.get("+draft/unreact")),
                                    reply_to,
                                ) {
                                    if !emoji.is_empty() {
                                        let _ = event_tx.send(IrcEvent::ReactionRemove {
                                            network: network.clone(),
                                            target,
                                            nick: sender,
                                            emoji: emoji.clone(),
                                            reply_to: rid.clone(),
                                        }).await;
                                    }
                                }
                            }
                        }
                    }
                }
                "REDACT" => {
                    if let (Some(target), Some(msgid)) = (msg.params.first(), msg.params.get(1)) {
                        let sender = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
                        let reason = msg.params.get(2).filter(|s| !s.is_empty()).cloned();
                        let _ = event_tx.send(IrcEvent::Redacted {
                            network: network.clone(),
                            target: target.clone(),
                            msgid: msgid.clone(),
                            sender,
                            reason,
                        }).await;
                    }
                }
                "MARKREAD" => {
                    if let Some(target) = msg.params.first() {
                        let ts = msg
                            .params
                            .get(1)
                            .and_then(|v| v.strip_prefix("timestamp="))
                            .and_then(parse_server_time)
                            .unwrap_or(0);
                        let _ = event_tx.send(IrcEvent::ReadMarker {
                            network: network.clone(),
                            target: target.clone(),
                            timestamp: ts,
                        }).await;
                    }
                }
                "RENAME" => {
                    if let (Some(old_name), Some(new_name)) = (msg.params.first(), msg.params.get(1)) {
                        let _ = event_tx.send(IrcEvent::ChannelRename {
                            network: network.clone(),
                            old_name: old_name.clone(),
                            new_name: new_name.clone(),
                            by: msg.prefix.as_ref().map(|p| p.nick.clone()),
                            reason: msg.params.get(2).filter(|s| !s.is_empty()).cloned(),
                        }).await;
                    }
                }
                "BOUNCER" => {
                    if msg.params.first().is_some_and(|p| p.eq_ignore_ascii_case("NETWORK")) {
                        if let Some(netid) = msg.params.get(1) {
                            let raw_attrs = msg.params.get(2).map(|s| s.as_str()).unwrap_or("");
                            let removed = raw_attrs == "*";
                            let attrs = if removed { BTreeMap::new() } else { parse_bouncer_attrs(raw_attrs) };
                            let _ = event_tx.send(IrcEvent::BouncerNetwork {
                                network: network.clone(),
                                netid: netid.clone(),
                                removed,
                                attrs,
                            }).await;
                        }
                    }
                }
                "REGISTER" | "VERIFY" => {
                    let status = msg.params.first().cloned().unwrap_or_default();
                    let account = msg.params.get(1).cloned().unwrap_or_default();
                    let message = msg.params.last().cloned().unwrap_or_default();
                    let _ = event_tx.send(IrcEvent::RegisterResult {
                        network: network.clone(),
                        command: msg.command.clone(),
                        status: status.clone(),
                        account: account.clone(),
                        message: message.clone(),
                    }).await;
                    let _ = event_tx.send(status_notice(
                        &network,
                        format!("[{}] {} {}: {}", msg.command, status, account, message),
                    )).await;
                }
                "730" => {
                    // RPL_MONONLINE: <client> :target1[,target2...]
                    let targets: Vec<String> = msg
                        .params
                        .get(1)
                        .map(|s| {
                            s.split(',')
                                .filter(|t| !t.is_empty())
                                .map(|t| t.split('!').next().unwrap_or(t).to_string())
                                .collect()
                        })
                        .unwrap_or_default();
                    if !targets.is_empty() {
                        let _ = event_tx.send(status_notice(
                            &network,
                            format!("Monitor online: {}", targets.join(", ")),
                        )).await;
                        let _ = event_tx.send(IrcEvent::MonitorOnline {
                            network: network.clone(),
                            targets,
                        }).await;
                    }
                }
                "731" => {
                    // RPL_MONOFFLINE: <client> :nick1[,nick2...]
                    let targets: Vec<String> = msg
                        .params
                        .get(1)
                        .map(|s| s.split(',').filter(|t| !t.is_empty()).map(str::to_string).collect())
                        .unwrap_or_default();
                    if !targets.is_empty() {
                        let _ = event_tx.send(status_notice(
                            &network,
                            format!("Monitor offline: {}", targets.join(", ")),
                        )).await;
                        let _ = event_tx.send(IrcEvent::MonitorOffline {
                            network: network.clone(),
                            targets,
                        }).await;
                    }
                }
                "732" => {
                    if let Some(list) = msg.params.get(1) {
                        let _ = event_tx.send(status_notice(&network, format!("Monitor list: {list}"))).await;
                    }
                }
                "733" => {
                    let _ = event_tx.send(status_notice(&network, "End of MONITOR list".into())).await;
                }
                "734" => {
                    let detail = msg.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
                    let _ = event_tx.send(status_notice(&network, format!("Monitor list full: {detail}"))).await;
                }
                "FAIL" | "WARN" | "NOTE" => {
                    let command = msg.params.first().cloned().unwrap_or_default();
                    let code = msg.params.get(1).cloned().unwrap_or_default();
                    let description = msg.params.last().cloned().unwrap_or_default();
                    let _ = event_tx.send(IrcEvent::StandardReply {
                        network: network.clone(),
                        kind: msg.command.clone(),
                        command: command.clone(),
                        code: code.clone(),
                        description: description.clone(),
                    }).await;
                    let _ = event_tx.send(status_notice(
                        &network,
                        format!("[{}] {} {}: {}", msg.command, command, code, description),
                    )).await;
                }
                "JOIN" => {
                    if let Some(chan) = msg.params.first() {
                        let host = msg.prefix.as_ref().and_then(|p| p.host.clone());
                        let address = msg.prefix.as_ref().and_then(address_of);
                        let nick = msg.prefix.map(|p| p.nick).unwrap_or_default();
                        let _ = event_tx.send(IrcEvent::Join {
                            network: network.clone(),
                            channel: chan.clone(),
                            nick: nick.clone(),
                            host,
                            address,
                        }).await;
                        if let Some(acct) = msg.params.get(1).filter(|s| !s.is_empty() && *s != "*") {
                            let _ = event_tx.send(IrcEvent::UserAccount {
                                network: network.clone(),
                                nick: nick.clone(),
                                account: Some(acct.clone()),
                            }).await;
                        }
                        if let Some(realname) = msg.params.get(2).filter(|s| !s.is_empty()) {
                            let _ = event_tx.send(IrcEvent::UserRealname {
                                network: network.clone(),
                                nick,
                                realname: realname.clone(),
                            }).await;
                        }
                    }
                }
                "KICK" => {
                    // KICK <channel> <nick> [reason], sent by the operator in the prefix.
                    if let (Some(chan), Some(victim)) = (msg.params.first(), msg.params.get(1)) {
                        let by = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
                        let _ = event_tx.send(IrcEvent::Kick {
                            network: network.clone(),
                            channel: chan.clone(),
                            nick: victim.clone(),
                            by,
                            reason: msg.params.get(2).cloned(),
                        }).await;
                    }
                }
                "PART" => {
                    if let Some(chan) = msg.params.first() {
                        let address = msg.prefix.as_ref().and_then(address_of);
                        let nick = msg.prefix.map(|p| p.nick).unwrap_or_default();
                        let message = msg.params.get(1).cloned();
                        let _ = event_tx.send(IrcEvent::Part {
                            network: network.clone(),
                            channel: chan.clone(),
                            nick,
                            message,
                            address,
                        }).await;
                    }
                }
                "QUIT" => {
                    let address = msg.prefix.as_ref().and_then(address_of);
                    let nick = msg.prefix.map(|p| p.nick).unwrap_or_default();
                    let message = msg.params.first().cloned();
                    let _ = event_tx.send(IrcEvent::Quit {
                        network: network.clone(),
                        nick,
                        message,
                        address,
                    }).await;
                }
                "NICK" => {
                    let host = msg.prefix.as_ref().and_then(|p| p.host.clone());
                    let address = msg.prefix.as_ref().and_then(address_of);
                    let old_nick = msg.prefix.map(|p| p.nick).unwrap_or_default();
                    let new_nick = msg.params.first().cloned().unwrap_or_default();
                    if let Ok(mut own) = own_nick.lock() {
                        if old_nick.eq_ignore_ascii_case(&own) {
                            *own = new_nick.clone();
                        }
                    }
                    let _ = event_tx.send(IrcEvent::NickChange {
                        network: network.clone(),
                        old_nick,
                        new_nick,
                        host,
                        address,
                    }).await;
                }
                "TOPIC" | "332" => {
                    // 332 = RPL_TOPIC
                    let (chan, topic) = if msg.command == "332" {
                        (
                            msg.params.get(1).cloned().unwrap_or_default(),
                            msg.params.get(2).cloned().unwrap_or_default(),
                        )
                    } else {
                        (
                            msg.params.first().cloned().unwrap_or_default(),
                            msg.params.get(1).cloned().unwrap_or_default(),
                        )
                    };
                    let prefs = fish_prefs.lock().map(|p| p.clone()).unwrap_or_default();
                    let key_owned = if prefs.process_incoming && might_be_fish(&topic) {
                        let keys = fish_keys.lock().await;
                        let key_target = crate::text::strip_status_prefix(&chan, chantypes.as_deref()).to_lowercase();
                        let active_fish_network = fish_network.lock().await.clone();
                        find_fish_key(&keys, &config.network, &active_fish_network, &key_target).cloned()
                    } else {
                        None
                    };
                    let (topic, _, _) = reveal_fish_text(&topic, key_owned.as_deref(), &prefs);
                    // 332 has the server as prefix; only a TOPIC message names who set it.
                    let set_by = if msg.command == "332" {
                        None
                    } else {
                        msg.prefix.map(|p| p.nick)
                    };
                    let _ = event_tx.send(IrcEvent::Topic {
                        network: network.clone(),
                        channel: chan,
                        topic,
                        set_by,
                    }).await;
                }
                "353" => {
                    // RPL_NAMREPLY: <client> <symbol> <channel> :[prefix]nick1 [prefix]nick2 ...
                    if msg.params.len() >= 4 {
                        let chan = msg.params[2].clone();
                        let names_str = msg.params[3].clone();
                        let names: Vec<String> = names_str
                            .split_whitespace()
                            .map(|s| s.to_string())
                            .collect();
                        let _ = event_tx.send(IrcEvent::Names {
                            network: network.clone(),
                            channel: chan,
                            names,
                        }).await;
                    }
                }
                "324" => {
                    // RPL_CHANNELMODEIS: <client> <channel> <modes> [params...]
                    if msg.params.len() >= 3 {
                        let _ = event_tx.send(IrcEvent::ChannelModes {
                            network: network.clone(),
                            channel: msg.params[1].clone(),
                            modes: msg.params[2].clone(),
                            params: msg.params[3..].to_vec(),
                        }).await;
                    }
                }
                // 346/348/367: invite, except and ban list entries.
                // 347/349/368: the matching end of list.
                "346" | "348" | "367" => {
                    let list = match msg.command.as_str() {
                        "346" => 'I',
                        "348" => 'e',
                        _ => 'b',
                    };
                    if let Some(event) = channel_list_event(&network, &msg.params, list) {
                        let _ = event_tx.send(event).await;
                    }
                }
                "347" | "349" | "368" => {
                    let list = match msg.command.as_str() {
                        "347" => 'I',
                        "349" => 'e',
                        _ => 'b',
                    };
                    if msg.params.len() >= 2 {
                        let _ = event_tx.send(IrcEvent::ChannelListEnd {
                            network: network.clone(),
                            channel: msg.params[1].clone(),
                            list,
                        }).await;
                    }
                }
                "MODE" => {
                    if msg.params.len() >= 2 {
                        let _ = event_tx.send(IrcEvent::Mode {
                            network: network.clone(),
                            target: msg.params[0].clone(),
                            modes: msg.params[1].clone(),
                            params: msg.params[2..].to_vec(),
                            by: msg.prefix.as_ref().map(|p| p.nick.clone()),
                        }).await;
                    }
                }
                _ => {}
            }
            if matches!(msg.command.as_str(), "CAP" | "001") {
                let ready = registered && (cap_enabled.contains("draft/metadata")
                    || (cap_enabled.contains("draft/metadata-2") && cap_enabled.contains("batch")));
                if ready && !avatar_subscribed {
                    let sub_line = metadata_subscribe_line(metadata_max_subs);
                    avatar_subscribed = writer_tx.try_send(sub_line).is_ok();
                } else if !ready {
                    avatar_subscribed = false;
                }
            }
        }
    }

    trace.step("disconnected", &end_reason);
    let reason = if end_reason == "closed by remote" {
        "Connection closed by remote".to_string()
    } else {
        format!("Connection lost: {end_reason}")
    };
    let _ = event_tx.send(IrcEvent::Disconnected { network, reason }).await;
}

#[cfg(test)]
mod tests {
    use super::{
        build_privmsg_lines, fish_encoded_len, find_fish_key, join_refused_event, read_line_capped, read_line_or_ping,
        ConnectConfig, IrcClient, FISH_CHUNK, MAX_READ_LINE,
    };
    use crate::text::is_channel_name_with;
    use crate::proxy::ProxyConfig;
    use crate::connection::event::IrcEvent;
    use std::collections::HashMap;
    use std::time::Duration;
    use tokio::sync::mpsc;

    #[test]
    fn join_refused_names_the_channel_from_473() {
        let params = vec!["me".to_string(), "#Example.talk".to_string(), "Cannot join channel (+i)".to_string()];
        match join_refused_event("BOPS", &params) {
            Some(IrcEvent::JoinRefused { network, channel }) => {
                assert_eq!(network, "BOPS");
                assert_eq!(channel, "#Example.talk");
            }
            other => panic!("expected JoinRefused, got {other:?}"),
        }
        assert!(join_refused_event("BOPS", &["me".to_string()]).is_none());
        assert!(join_refused_event("BOPS", &["me".to_string(), String::new()]).is_none());
    }

    #[test]
    fn only_a_quit_command_counts_as_quit() {
        assert!(super::is_quit_line("QUIT :Leaving"));
        assert!(super::is_quit_line("quit"));
        assert!(!super::is_quit_line("PRIVMSG #chan :QUIT now"));
        assert!(!super::is_quit_line("QUITE"));
        assert!(!super::is_quit_line(""));
    }

    pub(super) fn local_client(port: u16) -> (IrcClient, mpsc::Receiver<IrcEvent>) {
        let (tx, rx) = mpsc::channel(256);
        let config = ConnectConfig {
            network: "test".into(),
            host: "127.0.0.1".into(),
            port,
            use_tls: false,
            nick: "tester".into(),
            username: "tester".into(),
            realname: "tester".into(),
            password: None,
            altnick: None,
            sasl: None,
            tls_fingerprint: None,
            allow_self_signed: false,
            skip_motd: false,
        };
        (IrcClient::new(config, tx), rx)
    }

    #[test]
    fn whois_answers_read_like_the_address_book_expects() {
        let parse = |raw: &str| crate::protocol::IrcMessage::parse(raw).unwrap();
        assert_eq!(
            super::whois_line(&parse(":srv 311 me Alice alice host * :Real Name")).unwrap(),
            "Alice [alice@host] Real Name"
        );
        assert_eq!(
            super::whois_line(&parse(":srv 317 me Alice 30 1700000000 :seconds idle, signon time")).unwrap(),
            "Alice idle: 30 seconds"
        );
        assert!(super::whois_line(&parse(":srv 318 me Alice :End of /WHOIS list")).is_none());
    }

    #[tokio::test]
    async fn tagged_chat_preserves_fish_and_queues_batches_atomically() {
        let (mut client, _) = local_client(0);
        let (tx, mut rx) = mpsc::channel(4);
        client.writer_tx = Some(tx);
        let texts = vec!["hello one".to_string(), "hello two".to_string()];
        for key in ["cbc:test-only", "test-only"] {
            client.set_fish_key("#room", key).await;
            let echoes = client.send_chat_lines("#room", &texts, Some("m1"), Some("multiline")).await.unwrap();
            for (text, encrypted) in echoes {
                assert!(encrypted);
                let wire = rx.try_recv().unwrap();
                let body = wire.trim_end().strip_prefix("@+draft/reply=m1 PRIVMSG #room :").unwrap();
                assert!(!body.contains("hello"));
                assert_eq!(crate::FishCipher::new(key).decrypt(body).unwrap(), text);
            }
            assert!(rx.try_recv().is_err());
        }
        client.remove_fish_key("#room").await;
        assert!(client.send_chat_lines("#room", &texts, Some("bad;id"), None).await.is_err());
        client.send_raw("PING a").unwrap();
        assert!(client.send_chat_lines("#room", &texts, None, Some("multiline")).await.is_err());
        assert_eq!(rx.try_recv().unwrap(), "PING a\r\n");
        assert!(rx.try_recv().is_err());
        let echoes = client.send_chat_lines("#room", &texts, None, Some("multiline")).await.unwrap();
        assert_eq!(echoes, [("hello one\nhello two".to_string(), false)]);
        assert!(rx.try_recv().unwrap().starts_with("BATCH +ml"));
        assert!(rx.try_recv().unwrap().ends_with("PRIVMSG #room :hello one\r\n"));
        assert!(rx.try_recv().unwrap().ends_with("PRIVMSG #room :hello two\r\n"));
        assert!(rx.try_recv().unwrap().starts_with("BATCH -ml"));
    }

    #[test]
    fn every_line_of_an_encrypted_multiline_message_is_decrypted() {
        let key = "cbc:test-only";
        let enc = |text: &str| crate::FishCipher::new(key).encrypt(text).unwrap();
        let (first, second) = (enc("line one"), enc("line two"));
        let (head, tail) = second.split_at(second.len() / 2);
        let parts = vec![(first, false), (head.to_string(), false), (tail.to_string(), true), ("plain".to_string(), false)];
        let shown = super::reveal_multiline(&super::join_concat_lines(parts), Some(key), &Default::default());
        assert_eq!(shown, ("line one\nline two\nplain".to_string(), true, false));
    }

    #[tokio::test]
    async fn a_private_message_never_names_its_own_channel() {
        let raw = "@+draft/channel-context=#room;+channel-context=#room :Eve!u@h PRIVMSG tester :psst";
        let msg = crate::protocol::IrcMessage::parse(raw).unwrap();
        let line = super::decode_live_chat_line(
            &msg, "tester", "tester", None, &Default::default(), &Default::default(), &Default::default(), "net",
        ).await;
        assert_eq!(line.target, "tester");
    }

    #[tokio::test]
    async fn a_line_break_in_registration_is_refused_before_connecting() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.config.nick = "tester\r\nQUIT :bye".into();
        client.connect().await.unwrap();
        let event = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap();
        assert!(
            matches!(&event, IrcEvent::Error { message, .. } if message.contains("line breaks")),
            "{event:?}"
        );
        assert!(tokio::time::timeout(Duration::from_millis(100), listener.accept()).await.is_err());
    }

    #[tokio::test]
    async fn a_password_without_tls_is_warned_about() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.config.password = Some("secret".into());
        client.connect().await.unwrap();
        let event = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap();
        assert!(
            matches!(&event, IrcEvent::Error { message, .. } if message.contains("sent unencrypted")),
            "{event:?}"
        );
        client.shutdown();
    }

    #[tokio::test]
    async fn a_fingerprint_without_tls_is_refused() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.config.tls_fingerprint = Some("ab".repeat(32));
        client.connect().await.unwrap();
        let event = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap();
        assert!(
            matches!(&event, IrcEvent::Error { message, .. } if message.contains("needs TLS")),
            "{event:?}"
        );
        assert!(tokio::time::timeout(Duration::from_millis(100), listener.accept()).await.is_err());
    }

    #[tokio::test]
    async fn shutdown_ends_the_connection_and_closes_the_event_channel() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.connect().await.unwrap();
        let (_socket, _) = listener.accept().await.unwrap();
        client.shutdown();
        let end = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await;
        assert!(matches!(end, Ok(None)), "event channel must close after shutdown");
    }

    #[tokio::test]
    async fn failed_connection_closes_the_event_channel() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let (mut client, mut rx) = local_client(port);
        client.connect().await.unwrap();
        let first = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await;
        assert!(matches!(first, Ok(Some(IrcEvent::Error { .. }))));
        let end = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await;
        assert!(matches!(end, Ok(None)), "channel must close once the task has ended");
    }

    /// A client whose event queue holds only four events, connected to a server that sends `lines`
    /// channel messages at once and then closes.
    async fn flooded_client(lines: usize) -> (IrcClient, mpsc::Receiver<IrcEvent>) {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, _) = local_client(listener.local_addr().unwrap().port());
        let (tx, rx) = mpsc::channel(4);
        client.event_tx = Some(tx);
        client.connect().await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        tokio::spawn(async move {
            let burst: String = (0..lines).map(|i| format!(":Eve!u@192.0.2.1 PRIVMSG #room :{i}\r\n")).collect();
            let _ = socket.write_all(burst.as_bytes()).await;
            // Closing only the sending side: unread registration lines would turn a close into a reset.
            let _ = socket.shutdown().await;
            tokio::time::sleep(Duration::from_secs(20)).await;
        });
        (client, rx)
    }

    #[tokio::test]
    async fn a_slow_consumer_gets_every_line_of_a_burst_and_the_disconnect() {
        const LINES: usize = 5000;
        let (_client, mut rx) = flooded_client(LINES).await;
        let mut next = 0;
        loop {
            match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.expect("events stopped") {
                Some(IrcEvent::Message { text, .. }) => {
                    assert_eq!(text, next.to_string(), "a line is missing or out of order");
                    next += 1;
                    if next % 500 == 0 {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                }
                Some(IrcEvent::Disconnected { reason, .. }) => {
                    assert_eq!(reason, "Connection closed by remote");
                    break;
                }
                other => panic!("unexpected {other:?}"),
            }
        }
        assert_eq!(next, LINES);
    }

    #[tokio::test]
    async fn a_reader_waiting_on_a_full_queue_still_ends() {
        // By shutdown: the queued events come out, then the channel closes.
        let (client, mut rx) = flooded_client(100).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(rx.len() == 4 && !client.task.as_ref().unwrap().is_finished(), "the reader must be waiting");
        client.shutdown();
        let rest = tokio::time::timeout(Duration::from_secs(5), async {
            let mut n = 0;
            while rx.recv().await.is_some() {
                n += 1;
            }
            n
        })
        .await
        .expect("the task must end");
        assert!(rest <= 5, "{rest} events after shutdown");

        // By a receiver that is gone: the sends fail at once and the reader runs on to the end.
        let (client, rx) = flooded_client(100).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(rx);
        let task = client.task.clone().unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            while !task.is_finished() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("the task must end");
    }

    fn temp_log_dir(tag: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("ferric-client-test-{}-{tag}", std::process::id()))
    }

    async fn first_error(rx: &mut mpsc::Receiver<IrcEvent>) -> String {
        match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
            Ok(Some(IrcEvent::Error { message, .. })) => message,
            other => panic!("expected an error event, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn stalled_tls_handshake_times_out_and_names_the_step() {
        // Accepts the TCP connection, never answers the TLS handshake.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let _stall = tokio::spawn(async move {
            let (_socket, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        let dir = temp_log_dir("tls");
        let (mut client, mut rx) = local_client(port);
        client.config.use_tls = true;
        client.set_connect_timeout(Duration::from_millis(300));
        client.set_debug_log(Some(std::sync::Arc::new(crate::debuglog::DebugLog::new(dir.clone()))));
        client.connect().await.unwrap();
        let message = first_error(&mut rx).await;
        assert_eq!(
            message,
            format!("Connection failed to 127.0.0.1:{port} at tls handshake: timed out after 0.3s")
        );
        let log = std::fs::read_to_string(dir.join("connect-debug.log")).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        for want in [
            " test start | host 127.0.0.1 port ",
            "tls yes proxy no",
            " test dns resolved | 1 addresses",
            " test tcp connected | addr 1/1 ipv4",
            " test timeout at tls handshake | after 0.3s",
        ] {
            assert!(log.contains(want), "missing {want:?} in {log:?}");
        }
        assert!(!log.contains("tls handshake ok"));
    }

    #[tokio::test]
    async fn stalled_proxy_times_out_and_log_has_no_secrets() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_port = listener.local_addr().unwrap().port();
        let _stall = tokio::spawn(async move {
            let (_socket, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        let dir = temp_log_dir("proxy");
        let (mut client, mut rx) = local_client(6667);
        client.config.password = Some("serverpw-s3cret".into());
        client.set_proxy(
            Some(ProxyConfig {
                kind: crate::proxy::ProxyKind::Socks5,
                host: "127.0.0.1".into(),
                port: proxy_port,
                username: Some("proxyuser".into()),
            }),
            Some("proxypw-s3cret".into()),
        );
        client.set_connect_timeout(Duration::from_millis(300));
        client.set_debug_log(Some(std::sync::Arc::new(crate::debuglog::DebugLog::new(dir.clone()))));
        client.connect().await.unwrap();
        let message = first_error(&mut rx).await;
        assert_eq!(
            message,
            "Connection failed to 127.0.0.1:6667 at proxy connect: timed out after 0.3s"
        );
        let log = std::fs::read_to_string(dir.join("connect-debug.log")).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(log.contains("tls no proxy yes"), "{log:?}");
        assert!(log.contains(" test timeout at proxy connect | after 0.3s"), "{log:?}");
        for secret in ["s3cret", "proxyuser", "serverpw", "proxypw"] {
            assert!(!log.contains(secret), "{secret} leaked into {log:?}");
        }
    }

    #[tokio::test]
    async fn avatar_subscription_only_after_negotiation() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        for supported in [false, true] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
            client.connect().await.unwrap();
            let (socket, _) = listener.accept().await.unwrap();
            let (read, mut write) = socket.into_split();
            let mut lines = BufReader::new(read).lines();
            let caps = if supported { "batch draft/metadata-2=max-subs=10" } else { "batch" };
            write.write_all(format!(":s CAP * LS :{caps}\r\n").as_bytes()).await.unwrap();
            let mut subscribed = false;
            // The PONG goes ahead of paced lines, so it can come before the METADATA SUB.
            let mut ponged = false;
            loop {
                let line = tokio::time::timeout(Duration::from_secs(5), lines.next_line()).await.unwrap().unwrap().unwrap();
                if line.starts_with("CAP REQ ") {
                    assert_eq!(line.contains("metadata"), supported);
                    let ack = line.replace("CAP REQ", ":s CAP * ACK");
                    write.write_all(format!("{ack}\r\n").as_bytes()).await.unwrap();
                } else if line == "CAP END" {
                    write.write_all(b":s 001 tester :Hi\r\n:s METADATA Alice avatar * :https://example.org/a\r\nPING :end\r\n").await.unwrap();
                } else if line.starts_with("METADATA") {
                    assert!(line.starts_with("METADATA * SUB avatar"));
                    assert!(!subscribed);
                    subscribed = true;
                    if ponged {
                        break;
                    }
                } else if line.starts_with("PONG") {
                    ponged = true;
                    if subscribed || !supported {
                        break;
                    }
                }
            }
            assert_eq!(subscribed, supported);
            let mut received = false;
            while let Ok(event) = rx.try_recv() {
                if matches!(event, IrcEvent::Avatar { .. }) { received = true; }
            }
            assert_eq!(received, supported);
        }
    }

    #[tokio::test]
    async fn a_pong_goes_ahead_of_lines_waiting_for_their_send_slot() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, _rx) = local_client(listener.local_addr().unwrap().port());
        client.connect().await.unwrap();
        let (socket, _) = listener.accept().await.unwrap();
        let (read, mut write) = socket.into_split();
        let mut lines = tokio::io::BufReader::new(read).lines();
        for i in 0..20 {
            client.send_raw(&format!("PRIVMSG #c :line {i}")).unwrap();
        }
        write.write_all(b"PING :srv\r\n").await.unwrap();
        let mut before = 0;
        let pong = tokio::time::timeout(Duration::from_secs(3), async {
            while let Ok(Some(line)) = lines.next_line().await {
                if line == "PONG :srv" {
                    return true;
                }
                before += usize::from(line.starts_with("PRIVMSG"));
            }
            false
        })
        .await;
        assert_eq!(pong, Ok(true), "no PONG within 3 s");
        assert!(before < 20, "the PONG waited for all queued lines");
    }

    #[tokio::test]
    async fn skip_motd_hides_the_first_motd_but_not_a_later_one() {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.config.skip_motd = true;
        client.connect().await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        socket
            .write_all(
                b":srv 001 tester :Welcome\r\n:srv 375 tester :- MOTD -\r\n:srv 372 tester :- first\r\n\
                  :srv 376 tester :End\r\n:srv 375 tester :- MOTD -\r\n:srv 372 tester :- second\r\n:srv 376 tester :End\r\n",
            )
            .await
            .unwrap();
        drop(socket);
        let mut texts = Vec::new();
        while let Ok(Some(ev)) = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
            match ev {
                IrcEvent::Message { text, .. } => texts.push(text),
                IrcEvent::Disconnected { .. } => break,
                _ => {}
            }
        }
        assert!(!texts.iter().any(|t| t.contains("first")), "{texts:?}");
        assert!(texts.iter().any(|t| t.contains("second")), "{texts:?}");
    }

    #[tokio::test]
    async fn successful_connect_logs_each_step() {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dir = temp_log_dir("ok");
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.set_debug_log(Some(std::sync::Arc::new(crate::debuglog::DebugLog::new(dir.clone()))));
        client.connect().await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        socket.write_all(b":srv 001 tester :Welcome\r\n").await.unwrap();
        loop {
            match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
                Ok(Some(IrcEvent::Connected { .. })) => break,
                Ok(Some(_)) => {}
                other => panic!("connection ended early: {other:?}"),
            }
        }
        drop(socket);
        while let Ok(Some(ev)) = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
            if matches!(ev, IrcEvent::Disconnected { .. }) {
                break;
            }
        }
        let log = std::fs::read_to_string(dir.join("connect-debug.log")).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let steps = [
            "start |", "dns resolved |", "tcp connected |", "registration sent | NICK USER",
            "first line received |", "001 received |", "disconnected |",
        ];
        let mut at = 0;
        for want in steps {
            let found = log[at..].find(want).unwrap_or_else(|| panic!("missing {want:?} in {log:?}"));
            at += found;
        }
    }

    #[tokio::test]
    async fn connect_twice_is_refused() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, _rx) = local_client(listener.local_addr().unwrap().port());
        client.connect().await.unwrap();
        assert!(client.connect().await.is_err());
    }

    #[test]
    fn fish_key_found_under_config_network_when_isupport_name_differs() {
        let mut keys = HashMap::new();
        keys.insert("net-one-user:#chan.one".to_string(), "k1".to_string());
        keys.insert("net-two:#chan.two".to_string(), "k2".to_string());
        let found = find_fish_key(&keys, "net-one-user", "net-two", "#chan.one");
        assert_eq!(found.map(String::as_str), Some("k1"));
        let found = find_fish_key(&keys, "net-one-user", "net-two", "#chan.two");
        assert_eq!(found.map(String::as_str), Some("k2"));
        assert!(find_fish_key(&keys, "net-one-user", "net-two", "#other").is_none());
    }
    #[tokio::test]
    async fn non_utf8_bytes_do_not_end_the_read_loop() {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.connect().await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        socket
            .write_all(b":srv NOTICE tester :caf\xE9 \x80\r\n:srv 001 Assigned :Welcome\r\n")
            .await
            .unwrap();
        let mut raws = Vec::new();
        let mut texts = Vec::new();
        let mut connected = false;
        while !connected {
            match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
                Ok(Some(IrcEvent::Raw { raw, .. })) => raws.push(raw),
                Ok(Some(IrcEvent::Message { text, .. })) => texts.push(text),
                Ok(Some(IrcEvent::Connected { .. })) => connected = true,
                Ok(Some(_)) => {}
                other => panic!("connection ended early: {other:?}"),
            }
        }
        // The NOTICE arrives decoded as a message; only the registration reply is also sent raw.
        assert_eq!(texts[0], "caf\u{e9} \u{20AC}");
        assert_eq!(raws[0], ":srv 001 Assigned :Welcome");
        // 001 also gives us the server-assigned nick.
        assert_eq!(client.current_nick(), "Assigned");
        assert_eq!(client.nick(), "tester");
    }

    #[tokio::test]
    async fn an_invite_for_us_and_whois_answers_arrive_as_their_own_events() {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = local_client(listener.local_addr().unwrap().port());
        client.connect().await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        let lines = concat!(
            ":srv 001 tester :Welcome\r\n",
            ":Alice!a@h INVITE tester :#Room\r\n",
            ":Alice!a@h INVITE Bob #Other\r\n",
            ":srv 301 tester Carol :gone fishing\r\n",
            ":srv 311 tester Carol carol host * :Carol C\r\n",
            ":srv 301 tester Carol :gone fishing\r\n",
            ":srv 318 tester Carol :End of /WHOIS list\r\n",
            ":srv NOTICE tester :done\r\n",
        );
        socket.write_all(lines.as_bytes()).await.unwrap();
        let mut invites = Vec::new();
        let mut whois = Vec::new();
        let mut status = Vec::new();
        loop {
            match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
                Ok(Some(IrcEvent::Invite { channel, by, .. })) => invites.push((channel, by)),
                Ok(Some(IrcEvent::Whois { nick, text, away_reply, .. })) => whois.push((nick, text, away_reply)),
                Ok(Some(IrcEvent::Message { text, target, .. })) if target == "status" => status.push(text),
                Ok(Some(IrcEvent::Message { text, .. })) if text == "done" => break,
                Ok(Some(_)) => {}
                other => panic!("connection ended early: {other:?}"),
            }
        }
        assert_eq!(invites, vec![("#Room".to_string(), "Alice".to_string())]);
        // An invite for someone else (invite-notify) stays a status line.
        assert!(status.iter().any(|t| t == "Alice invites Bob to #Other"));
        assert_eq!(
            whois,
            vec![
                ("Carol".to_string(), "Carol is away: gone fishing".to_string(), true),
                ("Carol".to_string(), "Carol [carol@host] Carol C".to_string(), false),
                ("Carol".to_string(), "Carol is away: gone fishing".to_string(), false),
            ]
        );
    }

    #[tokio::test]
    async fn read_line_capped_limits_and_decodes() {
        let long = format!("{}\r\nnext\n", "x".repeat(MAX_READ_LINE * 3));
        let mut data = long.into_bytes();
        data.extend_from_slice(b"caf\xE9\nlast");
        let mut reader = tokio::io::BufReader::new(&data[..]);
        let mut buf = Vec::new();
        let first = read_line_capped(&mut reader, &mut buf).await.unwrap().unwrap();
        assert_eq!(first.len(), MAX_READ_LINE);
        assert!(first.bytes().all(|b| b == b'x'));
        assert_eq!(read_line_capped(&mut reader, &mut buf).await.unwrap().unwrap(), "next");
        assert_eq!(read_line_capped(&mut reader, &mut buf).await.unwrap().unwrap(), "caf\u{e9}");
        assert_eq!(read_line_capped(&mut reader, &mut buf).await.unwrap().unwrap(), "last");
        assert!(read_line_capped(&mut reader, &mut buf).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn a_silent_connection_is_pinged_and_then_given_up() {
        use tokio::io::AsyncWriteExt;
        let (idle, wait) = (Duration::from_millis(100), Duration::from_millis(400));
        let (mut server, client) = tokio::io::duplex(256);
        let mut reader = tokio::io::BufReader::new(client);
        let (ping_tx, mut ping_rx) = mpsc::channel(8);
        let mut buf = Vec::new();

        // Half a line, silence, then the rest after our PING: the line arrives whole.
        server.write_all(b"PONG :fer").await.unwrap();
        let answer = tokio::spawn(async move {
            let ping = ping_rx.recv().await;
            server.write_all(b"ric\r\n").await.unwrap();
            (ping, server, ping_rx)
        });
        let line = read_line_or_ping(&mut reader, &mut buf, &ping_tx, idle, wait).await.unwrap();
        assert_eq!(line.as_deref(), Some("PONG :ferric"));
        let (ping, _server, mut ping_rx) = answer.await.unwrap();
        assert_eq!(ping.as_deref(), Some("PING :ferric\r\n"));

        // The socket stays open but nothing comes any more.
        let error = read_line_or_ping(&mut reader, &mut buf, &ping_tx, idle, wait).await.unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::TimedOut);
        assert!(ping_rx.try_recv().is_ok());
    }

    #[tokio::test]
    async fn read_line_converts_ansi_colours() {
        let data = b"PRIVMSG #x :ago\x1b[93m\xE2\x99\x94\x1b[0m)\r\n".to_vec();
        let mut reader = tokio::io::BufReader::new(&data[..]);
        let mut buf = Vec::new();
        let line = read_line_capped(&mut reader, &mut buf).await.unwrap().unwrap();
        assert!(!line.contains('\u{1b}'), "raw ESC left in: {line:?}");
        assert!(line.contains("\u{3}08\u{2654}"), "crown not converted: {line:?}");
    }

    fn payload<'a>(line: &'a str, target: &str) -> &'a str {
        line.strip_prefix(&format!("PRIVMSG {} :", target)).expect("PRIVMSG prefix")
    }

    #[test]
    fn long_encrypted_message_is_split_under_the_line_limit() {
        let text = "The quick brown fox jumps over the lazy dog. ".repeat(40);
        let text = text.trim_end().to_string();
        for key in ["plainkey123", "cbc:cbckey456"] {
            let lines = build_privmsg_lines("#chan", &text, Some(key)).unwrap();
            assert!(lines.len() > 1);
            let cipher = crate::crypto::fish::FishCipher::new(key);
            let mut joined = Vec::new();
            for line in &lines {
                assert!(line.len() + 2 < 510, "line of {} bytes", line.len());
                let plain = cipher.decrypt(payload(line, "#chan")).unwrap();
                assert!(!plain.is_empty());
                joined.push(plain);
            }
            assert_eq!(joined.join(" "), text, "key {key}");
        }
    }

    #[test]
    fn encoded_length_formula_matches_the_cipher() {
        for key in ["plainkey123", "cbc:cbckey456"] {
            let cipher = crate::crypto::fish::FishCipher::new(key);
            for n in 1..=FISH_CHUNK {
                let enc = cipher.encrypt(&"a".repeat(n)).unwrap();
                assert_eq!(enc.len(), fish_encoded_len(cipher.is_cbc(), n), "{key} n={n}");
            }
        }
    }

    #[test]
    fn long_plain_message_is_split_at_400_bytes() {
        let text = format!("{} tail", "word ".repeat(200));
        let lines = build_privmsg_lines("nick", &text, None).unwrap();
        assert!(lines.len() >= 3);
        for line in &lines {
            assert!(payload(line, "nick").len() <= 400);
            assert!(line.len() + 2 < 510);
        }
        let joined: Vec<&str> = lines.iter().map(|l| payload(l, "nick")).collect();
        assert_eq!(joined.join(" "), text);
        // Multi-byte text is never cut inside a character.
        let lines = build_privmsg_lines("nick", &"\u{e9}".repeat(900), None).unwrap();
        assert!(lines.iter().all(|l| payload(l, "nick").chars().all(|c| c == '\u{e9}')));
    }

    #[test]
    fn short_and_multiline_messages() {
        assert_eq!(build_privmsg_lines("#c", "hi", None).unwrap(), vec!["PRIVMSG #c :hi"]);
        // Empty segments before separators are forwarded; a trailing separator adds none; spaces after a
        // separator are skipped.
        assert_eq!(
            build_privmsg_lines("#c", "a\r\n\r\nb", None).unwrap(),
            vec!["PRIVMSG #c :a", "PRIVMSG #c :", "PRIVMSG #c :b"]
        );
        assert_eq!(
            build_privmsg_lines("#c", "\r\n  x\n", None).unwrap(),
            vec!["PRIVMSG #c :", "PRIVMSG #c :x"]
        );
        // The text is cut to 0x2800 minus the target's length: 10238 units for a two-unit target.
        let long = "a".repeat(10300);
        let sent: usize = build_privmsg_lines("#c", &long, None)
            .unwrap()
            .iter()
            .map(|l| l.len() - "PRIVMSG #c :".len())
            .sum();
        assert_eq!(sent, 0x2800 - 2);
        // A newline never lets text become a second command.
        let lines = build_privmsg_lines("#c", "a\r\nQUIT :x", None).unwrap();
        assert_eq!(lines, vec!["PRIVMSG #c :a", "PRIVMSG #c :QUIT :x"]);
    }

    #[test]
    fn find_fish_key_unaffected_by_channel_types() {
        // PRIVMSG key lookup uses the shared channel check.
        assert!(is_channel_name_with("&ops", None));
        assert!(!is_channel_name_with("&ops", Some("#")));
    }

}

/// The text of an error reply: everything after our own nick, as the server sent it.
fn error_text(msg: &IrcMessage) -> String {
    msg.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ")
}

/// One WHO reply (352) as a status line: `nick [user@host] flags realname`. None when the reply has
/// fewer parameters than the standard form.
fn who_line(msg: &IrcMessage) -> Option<String> {
    let p = &msg.params;
    if p.len() < 8 {
        return None;
    }
    let (user, host, nick, flags) = (&p[2], &p[3], &p[5], &p[6]);
    let realname = p[7].split_once(' ').map(|(_, real)| real).unwrap_or("");
    Some(format!("{nick} [{user}@{host}] {flags} {realname}"))
}

/// True when a message is our own line echoed back under echo-message: the sender is our nick and
/// the capability is on. Such a line is already in the chat, so it is not shown twice.
fn is_own_echo(echo_enabled: bool, sender: &str, own_nick: &str) -> bool {
    echo_enabled && !own_nick.is_empty() && sender.eq_ignore_ascii_case(own_nick)
}

/// The status line for an IRCv3 notification about another user.
fn capability_notice(command: &str, who: &str, params: &[String]) -> String {
    let arg = |i: usize| params.get(i).map(String::as_str).unwrap_or("");
    match command {
        "AWAY" if params.is_empty() => format!("{who} is back"),
        "AWAY" => format!("{who} is away: {}", arg(0)),
        "ACCOUNT" if arg(0) == "*" => format!("{who} logged out of its account"),
        "ACCOUNT" => format!("{who} is logged in as {}", arg(0)),
        "CHGHOST" => format!("{who} is now {}@{}", arg(0), arg(1)),
        "SETNAME" => format!("{who} changed the real name to {}", arg(0)),
        "INVITE" => format!("{who} invites {} to {}", arg(0), arg(1)),
        _ => format!("{who}: {command}"),
    }
}

/// An INVITE whose target is our own nick: `INVITE <nick> <channel>`.
fn invite_for_us(params: &[String], own_nick: &str) -> bool {
    params.len() >= 2 && !own_nick.is_empty() && params[0].eq_ignore_ascii_case(own_nick)
}

/// Milliseconds since the epoch for an IRCv3 server-time value (`YYYY-MM-DDThh:mm:ss[.sss]Z`).
fn parse_server_time(value: &str) -> Option<u64> {
    let (date, time) = value.strip_suffix('Z')?.split_once('T')?;
    let mut d = date.split('-');
    let year: i64 = d.next()?.parse().ok()?;
    let month: i64 = d.next()?.parse().ok()?;
    let day: i64 = d.next()?.parse().ok()?;
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.split(':');
    let hour: i64 = t.next()?.parse().ok()?;
    let minute: i64 = t.next()?.parse().ok()?;
    let second: i64 = t.next()?.parse().ok()?;
    let frac_chars: String = frac.chars().take(3).collect();
    let millis: i64 = format!("{frac_chars:0<3}").parse().ok()?;
    // Days since 1970-01-01 (proleptic Gregorian calendar).
    let y = if month <= 2 { year.checked_sub(1)? } else { year };
    let era = if y >= 0 { y } else { y.checked_sub(399)? } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era.checked_mul(146_097)?.checked_add(doe)?.checked_sub(719_468)?;
    let seconds = days
        .checked_mul(86_400)?
        .checked_add(hour.checked_mul(3_600)?)?
        .checked_add(minute.checked_mul(60)?)?
        .checked_add(second)?;
    u64::try_from(seconds.checked_mul(1_000)?.checked_add(millis)?).ok()
}

/// A server notice for the status window.
fn status_notice(network: &str, text: String) -> IrcEvent {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    IrcEvent::Message {
        sender_address: None,
        network: network.to_string(),
        target: "status".into(),
        sender: "*".into(),
        spans: Vec::new(),
        text,
        is_notice: true,
        is_action: false,
        is_encrypted: false,
        timestamp: now,
        sender_host: None,
        msgid: None,
        reply_to: None,
        is_bot: false,
    }
}

fn now_unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

enum ActiveBatch {
    Chathistory {
        target: String,
        end_of_history: bool,
        items: Vec<HistoryItem>,
    },
    ChathistoryTargets {
        targets: Vec<(String, u64)>,
    },
    Multiline {
        target: String,
        sender: String,
        sender_host: Option<String>,
        sender_address: Option<String>,
        timestamp: u64,
        msgid: Option<String>,
        reply_to: Option<String>,
        is_bot: bool,
        is_oper: bool,
        is_notice: bool,
        lines: Vec<(String, bool)>,
        parent_batch: Option<String>,
    },
}

struct DecodedChatLine {
    target: String,
    sender: String,
    text: String,
    is_notice: bool,
    is_action: bool,
    is_encrypted: bool,
    timestamp: u64,
    sender_host: Option<String>,
    sender_address: Option<String>,
    msgid: Option<String>,
    reply_to: Option<String>,
    is_bot: bool,
    is_oper: bool,
}

async fn resolve_fish_key(
    fish_keys: &Arc<Mutex<HashMap<String, String>>>,
    fish_network: &Arc<Mutex<String>>,
    config_network: &str,
    target: &str,
    sender: &str,
    own: &str,
    chantypes: Option<&str>,
) -> Option<String> {
    let keys = fish_keys.lock().await;
    let clean_target = crate::text::strip_status_prefix(target, chantypes);
    let key_target = if is_channel_name_with(clean_target, chantypes) {
        clean_target.to_lowercase()
    } else if sender.eq_ignore_ascii_case(own) {
        target.to_lowercase()
    } else {
        sender.to_lowercase()
    };
    let active_fish_network = fish_network.lock().await.clone();
    find_fish_key(&keys, config_network, &active_fish_network, &key_target).cloned()
}

#[allow(clippy::too_many_arguments)]
async fn decode_live_chat_line(
    msg: &IrcMessage,
    raw_target: &str,
    own: &str,
    chantypes: Option<&str>,
    fish_prefs: &Arc<std::sync::Mutex<FishPrefs>>,
    fish_keys: &Arc<Mutex<HashMap<String, String>>>,
    fish_network: &Arc<Mutex<String>>,
    config_network: &str,
) -> DecodedChatLine {
    let is_notice = msg.command == "NOTICE";
    // `+channel-context` is not followed: any stranger can set it, and a private message shown in a
    // channel reads as said there and gets answered in public.
    let target = raw_target.to_string();
    let text = msg.params.get(1).cloned().unwrap_or_default();
    let sender = msg.prefix.as_ref().map(|p| p.nick.clone()).unwrap_or_default();
    let sender_host = msg.prefix.as_ref().and_then(|p| p.host.clone());
    let sender_address = msg.prefix.as_ref().and_then(address_of);

    let prefs = fish_prefs.lock().map(|p| p.clone()).unwrap_or_default();
    let key_owned = if prefs.process_incoming && might_be_fish(&text) {
        resolve_fish_key(fish_keys, fish_network, config_network, &target, &sender, own, chantypes).await
    } else {
        None
    };
    let (display_text, is_encrypted, is_action) = reveal_fish_text(&text, key_owned.as_deref(), &prefs);
    let timestamp = msg.tags.get("time").and_then(|t| parse_server_time(t)).unwrap_or_else(now_unix_ms);
    let msgid = msg.tags.get("msgid").filter(|s| !s.is_empty()).cloned();
    let reply_to = msg.tags.get("+draft/reply").or_else(|| msg.tags.get("+reply")).filter(|s| !s.is_empty()).cloned();
    let is_bot = msg.tags.contains_key("bot");
    let is_oper = msg.tags.contains_key("oper") || msg.tags.contains_key("draft/oper-tag");

    DecodedChatLine {
        target, sender, text: display_text, is_notice, is_action, is_encrypted,
        timestamp, sender_host, sender_address, msgid, reply_to, is_bot, is_oper,
    }
}

#[allow(clippy::too_many_arguments)]
async fn decode_history_chat_line(
    msg: &IrcMessage,
    batch_target: &str,
    own: &str,
    chantypes: Option<&str>,
    fish_prefs: &Arc<std::sync::Mutex<FishPrefs>>,
    fish_keys: &Arc<Mutex<HashMap<String, String>>>,
    fish_network: &Arc<Mutex<String>>,
    config_network: &str,
) -> Option<HistoryItem> {
    let raw_target = msg.params.first().map(|s| s.as_str()).unwrap_or(batch_target);
    let d = decode_live_chat_line(
        msg, raw_target, own, chantypes, fish_prefs, fish_keys, fish_network, config_network,
    ).await;
    Some(HistoryItem {
        sender: d.sender,
        target: if batch_target.is_empty() { d.target } else { batch_target.to_string() },
        text: d.text,
        is_notice: d.is_notice,
        is_action: d.is_action,
        is_encrypted: d.is_encrypted,
        timestamp: d.timestamp,
        sender_host: d.sender_host,
        msgid: d.msgid,
        reply_to: d.reply_to,
        is_bot: d.is_bot,
        is_oper: d.is_oper,
        reactions: BTreeMap::new(),
        redacted: false,
        redact_reason: None,
    })
}

fn parse_bouncer_attrs(raw: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for pair in raw.split(';') {
        if pair.is_empty() { continue; }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if !k.is_empty() {
            out.insert(k.to_string(), crate::protocol::message::unescape_tag_value(v));
        }
    }
    out
}

const METADATA_KEYS: &[&str] = &[
    "avatar", "display-name", "color", "status", "pronouns", "bot", "homepage",
];

fn metadata_subscribe_line(max_subs: Option<usize>) -> String {
    let limit = max_subs.unwrap_or(METADATA_KEYS.len()).clamp(1, METADATA_KEYS.len());
    let keys = METADATA_KEYS[..limit].join(" ");
    format!("METADATA * SUB {keys}\r\n")
}

fn is_supported_metadata_key(key: &str) -> bool {
    METADATA_KEYS.iter().any(|k| key.eq_ignore_ascii_case(k))
}

#[cfg(test)]
fn avatar_event(network: &str, msg: &IrcMessage) -> Option<IrcEvent> {
    let fields = msg.params.get(usize::from(msg.command == "761")..)?;
    let [nick, key, visibility, ..] = fields else { return None };
    if !key.eq_ignore_ascii_case("avatar") || visibility != "*" || fields.len() > 4
        || nick.is_empty() || nick.len() > 128 || nick.starts_with(['#', '&', '+', '!', '*', '$']) {
        return None;
    }
    let value = fields.get(3).filter(|v| !v.is_empty());
    if value.is_some_and(|v| v.len() > 350) { return None; }
    Some(IrcEvent::Avatar { network: network.into(), nick: nick.clone(), value: value.cloned() })
}

fn metadata_events(network: &str, msg: &IrcMessage) -> Vec<IrcEvent> {
    let mut out = Vec::new();
    if msg.command == "766" {
        // RPL_KEYNOTSET: <client> <target> <key> :Key not set
        let Some(target) = msg.params.get(1).filter(|t| !t.is_empty() && t.len() <= 128) else { return out; };
        let Some(key) = msg.params.get(2).filter(|k| is_supported_metadata_key(k)) else { return out; };
        let norm_key = key.to_ascii_lowercase();
        out.push(IrcEvent::Metadata {
            network: network.into(),
            target: target.clone(),
            key: norm_key.clone(),
            value: None,
        });
        if norm_key == "avatar" && !target.starts_with(['#', '&', '+', '!', '*', '$']) {
            out.push(IrcEvent::Avatar { network: network.into(), nick: target.clone(), value: None });
        }
        return out;
    }
    let has_client_prefix = matches!(msg.command.as_str(), "760" | "761");
    let Some(fields) = msg.params.get(usize::from(has_client_prefix)..) else { return out; };
    let [target, key, visibility, ..] = fields else { return out; };
    if visibility != "*" || fields.len() > 4 || target.is_empty() || target.len() > 128 || !is_supported_metadata_key(key) {
        return out;
    }
    let norm_key = key.to_ascii_lowercase();
    let max_len = if norm_key == "avatar" || norm_key == "homepage" { 350 } else { 256 };
    let value = fields
        .get(3)
        .filter(|v| !v.is_empty())
        .map(|v| v.chars().filter(|c| !matches!(c, '\r' | '\n' | '\0')).collect::<String>())
        .filter(|v| !v.is_empty() && v.len() <= max_len);
    out.push(IrcEvent::Metadata {
        network: network.into(),
        target: target.clone(),
        key: norm_key.clone(),
        value: value.clone(),
    });
    if norm_key == "avatar" && !target.starts_with(['#', '&', '+', '!', '*', '$']) {
        out.push(IrcEvent::Avatar { network: network.into(), nick: target.clone(), value });
    }
    out
}

/// Capabilities this client asks for when the server offers them.
const WANTED_CAPS: &[&str] = &[
    "multi-prefix",
    "extended-join",
    "echo-message",
    "server-time",
    "message-tags",
    "away-notify",
    "account-notify",
    "userhost-in-names",
    "chghost",
    "setname",
    "invite-notify",
    "cap-notify",
    "monitor",
    "account-tag",
    "batch",
    "labeled-response",
    "draft/chathistory",
    "chathistory",
    "draft/event-playback",
    "extended-monitor",
    "standard-replies",
    "draft/multiline",
    "multiline",
    "draft/message-redaction",
    "draft/read-marker",
    "draft/channel-rename",
    "draft/pre-away",
    "draft/account-registration",
    "soju.im/bouncer-networks",
    "soju.im/bouncer-networks-notify",
    "UTF8ONLY",
];

/// The capabilities to request now: the wanted ones the server offers and that are not enabled yet,
/// plus SASL when credentials are set.
fn capabilities_to_request(
    offered: &std::collections::HashSet<String>,
    enabled: &std::collections::HashSet<String>,
    want_sasl: bool,
) -> Vec<&'static str> {
    let metadata = if offered.contains("draft/metadata-2") && offered.contains("batch") {
        "draft/metadata-2"
    } else {
        "draft/metadata"
    };
    WANTED_CAPS
        .iter()
        .copied()
        .chain((!enabled.contains("draft/metadata") && !enabled.contains("draft/metadata-2")).then_some(metadata))
        .chain(want_sasl.then_some("sasl"))
        .filter(|cap| offered.contains(*cap) && !enabled.contains(*cap))
        .collect()
}

/// Standard base64 (RFC 4648) with padding, for the SASL PLAIN payload.
fn base64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = chunk.get(1).copied().unwrap_or(0);
        let b2 = chunk.get(2).copied().unwrap_or(0);
        let n = (u32::from(b0) << 16) | (u32::from(b1) << 8) | u32::from(b2);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[((n >> (18 - 6 * i)) & 0x3f) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The base64 payload split into SASL lines of at most 400 characters. An empty payload is "+",
/// and a payload of exactly 400 characters is followed by "+" to end it.
fn sasl_chunks(encoded: &str) -> Vec<String> {
    if encoded.is_empty() {
        return vec!["+".to_string()];
    }
    let mut lines: Vec<String> = encoded
        .as_bytes()
        .chunks(400)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect();
    if encoded.len() % 400 == 0 {
        lines.push("+".to_string());
    }
    lines
}

/// The nick for the next refusal: the configured alternate first, then the base with numbers.
/// `attempt` counts the refusals so far; the numbers start at 1 after the alternate.
fn nick_candidate(base: &str, altnick: Option<&str>, attempt: u32) -> String {
    match altnick {
        Some(alt) if attempt == 0 => alt.to_string(),
        Some(_) => alternate_nick(base, attempt),
        None => alternate_nick(base, attempt + 1),
    }
}

/// How many alternate nicks are tried after a refusal before registration (433).
const MAX_NICK_ATTEMPTS: u32 = 10;

/// The nick for attempt `attempt` (1-based) after a refusal: the base with the attempt number
/// appended. The base is cut so the result keeps to 9 characters, the limit of RFC 1459 servers.
fn alternate_nick(base: &str, attempt: u32) -> String {
    const NICKLEN: usize = 9;
    let digits = attempt.to_string();
    let keep = NICKLEN.saturating_sub(digits.len()).max(1);
    let stem: String = base.chars().take(keep).collect();
    format!("{stem}{digits}")
}

#[cfg(test)]
mod wire_tests {
    use super::wire_line;

    #[test]
    fn wire_line_refuses_embedded_line_breaks() {
        assert_eq!(wire_line("PRIVMSG a :hi").unwrap(), "PRIVMSG a :hi\r\n");
        assert_eq!(wire_line("PRIVMSG a :hi\r\n").unwrap(), "PRIVMSG a :hi\r\n");
        assert!(wire_line("PRIVMSG a :hi\r\nQUIT").is_err());
        assert!(wire_line("PRIVMSG a :hi\nQUIT").is_err());
        assert!(wire_line("PRIVMSG a :hi\rQUIT").is_err());
        assert!(wire_line("PRIVMSG a :hi\0").is_err());
    }
}

#[cfg(test)]
mod nick_tests {
    use super::{alternate_nick, MAX_NICK_ATTEMPTS};

    #[test]
    fn the_configured_alternate_is_tried_first() {
        use super::nick_candidate;
        assert_eq!(nick_candidate("Alice", Some("Ali"), 0), "Ali");
        assert_eq!(nick_candidate("Alice", Some("Ali"), 1), "Alice1");
        assert_eq!(nick_candidate("Alice", None, 0), "Alice1");
        assert_eq!(nick_candidate("Alice", None, 1), "Alice2");
    }

    #[test]
    fn alternate_nicks_stay_within_nine_characters_and_differ() {
        assert_eq!(alternate_nick("Alice", 1), "Alice1");
        assert_eq!(alternate_nick("Alexandrina", 2), "Alexandr2");
        assert_eq!(alternate_nick("Alexandrina", 10), "Alexand10");
        assert_eq!(alternate_nick("Bob", MAX_NICK_ATTEMPTS), "Bob10");
        let all: Vec<String> = (1..=MAX_NICK_ATTEMPTS).map(|n| alternate_nick("Carol", n)).collect();
        let unique: std::collections::HashSet<&String> = all.iter().collect();
        assert_eq!(unique.len(), all.len());
        assert!(all.iter().all(|nick| nick.chars().count() <= 9));
    }
}

#[cfg(test)]
mod reply_tests {
    use super::{capability_notice, error_text, parse_server_time, who_line, IrcMessage};

    #[test]
    fn a_who_reply_reads_as_nick_host_flags_and_name() {
        let msg = IrcMessage::parse(":srv 352 me #chan ~u host.example srv nick H :0 Real Name").unwrap();
        assert_eq!(who_line(&msg).as_deref(), Some("nick [~u@host.example] H Real Name"));
    }

    #[test]
    fn ircv3_notices_read_as_status_lines() {
        assert_eq!(capability_notice("AWAY", "Ann", &["gone".to_string()]), "Ann is away: gone");
        assert_eq!(capability_notice("AWAY", "Ann", &[]), "Ann is back");
        assert_eq!(capability_notice("ACCOUNT", "Ann", &["*".to_string()]), "Ann logged out of its account");
        assert_eq!(capability_notice("CHGHOST", "Ann", &["u2".to_string(), "h2".to_string()]), "Ann is now u2@h2");
    }

    #[test]
    fn server_time_is_read_in_milliseconds() {
        assert_eq!(parse_server_time("1970-01-01T00:00:01.500Z"), Some(1_500));
        assert_eq!(parse_server_time("2026-11-22T10:00:00.000Z"), Some(1_795_341_600_000));
        assert_eq!(parse_server_time("2026-11-22T10:00:00Z"), Some(1_795_341_600_000));
        assert_eq!(parse_server_time("not a time"), None);
    }


    #[test]
    fn an_error_reply_keeps_its_target_and_reason() {
        let join = IrcMessage::parse(":srv 471 me #chan :Cannot join channel (+l)").unwrap();
        assert_eq!(error_text(&join), "#chan Cannot join channel (+l)");
        let nick = IrcMessage::parse(":srv 401 me ghost :No such nick/channel").unwrap();
        assert_eq!(error_text(&nick), "ghost No such nick/channel");
    }
}

#[cfg(test)]
mod cap_tests {
    use super::{
        base64_encode, capabilities_to_request, fish_command_parts, is_own_echo, prepare_outgoing,
        reveal_fish_text, sasl_chunks, FishPrefs, FISH_MARK,
    };
    use crate::crypto::fish::FishCipher;
    use std::collections::HashSet;

    #[test]
    fn only_our_own_line_is_dropped_under_echo_message() {
        assert!(is_own_echo(true, "Ferric", "ferric"));
        assert!(!is_own_echo(false, "Ferric", "ferric"));
        assert!(!is_own_echo(true, "Ann", "ferric"));
        assert!(!is_own_echo(true, "Ferric", ""));
    }

    #[test]
    fn base64_matches_the_rfc_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64_encode(b"\0alice\0secret"), "AGFsaWNlAHNlY3JldA==");
    }

    #[test]
    fn a_long_payload_is_split_and_closed_when_it_fills_the_last_line() {
        assert_eq!(sasl_chunks(""), vec!["+".to_string()]);
        assert_eq!(sasl_chunks("abc"), vec!["abc".to_string()]);
        let exact = "a".repeat(400);
        assert_eq!(sasl_chunks(&exact), vec![exact.clone(), "+".to_string()]);
        let long = "b".repeat(401);
        let parts = sasl_chunks(&long);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0].len(), 400);
        assert_eq!(parts[1], "b");
    }

    #[test]
    fn avatars_need_metadata_and_parse_updates_and_removals() {
        let request = |caps: &[&str]| {
            capabilities_to_request(&caps.iter().map(|s| s.to_string()).collect(), &Default::default(), false)
        };
        assert!(request(&["draft/metadata-2"]).is_empty());
        assert_eq!(request(&["draft/metadata"]), ["draft/metadata"]);
        assert_eq!(request(&["draft/metadata", "draft/metadata-2", "batch"]), ["batch", "draft/metadata-2"]);
        let parse = |s| super::avatar_event("net", &crate::protocol::IrcMessage::parse(s).unwrap());
        use crate::connection::event::IrcEvent::Avatar;
        for line in [":s METADATA Ada avatar * :https://example.org/a", ":s 761 me Ada avatar * :https://example.org/a"] {
            assert!(matches!(parse(line), Some(Avatar {nick, value:Some(v), ..}) if nick=="Ada" && v=="https://example.org/a"));
        }
        assert!(matches!(parse(":s METADATA Ada avatar *"), Some(Avatar {value:None,..})));
        assert!(parse(":s METADATA #room avatar * :test").is_none());
        assert!(parse(":s METADATA Ada status * :test").is_none());
    }

    #[test]
    fn only_wanted_and_offered_capabilities_are_requested() {
        let offered: HashSet<String> = ["multi-prefix", "sasl", "tls", "server-time"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let enabled: HashSet<String> = ["server-time".to_string()].into();
        assert_eq!(capabilities_to_request(&offered, &enabled, false), vec!["multi-prefix"]);
        assert_eq!(capabilities_to_request(&offered, &enabled, true), vec!["multi-prefix", "sasl"]);
    }

    #[test]
    fn fish_defaults_leave_actions_notices_and_topics_clear() {
        let prefs = FishPrefs::default();
        let key = Some("secret123");
        let action = prepare_outgoing("PRIVMSG", "\u{1}ACTION hi\u{1}", key, &prefs).unwrap();
        assert!(!action.encrypted);
        assert_eq!(action.wire, "\u{1}ACTION hi\u{1}");
        let notice = prepare_outgoing("NOTICE", "hello", key, &prefs).unwrap();
        assert!(!notice.encrypted);
        let topic = prepare_outgoing("TOPIC", "hello", key, &prefs).unwrap();
        assert!(!topic.encrypted);
        let msg = prepare_outgoing("PRIVMSG", "hello", key, &prefs).unwrap();
        assert!(msg.encrypted);
        assert_eq!(msg.key.as_deref(), key);
    }

    #[test]
    fn fish_plain_prefix_strips_and_skips_the_key() {
        let prefs = FishPrefs::default();
        let out = prepare_outgoing("PRIVMSG", "+p hello", Some("secret123"), &prefs).unwrap();
        assert!(!out.encrypted);
        assert_eq!(out.wire, "hello");
        assert!(out.key.is_none());
    }

    #[test]
    fn fish_action_on_wraps_the_ciphertext() {
        let mut prefs = FishPrefs::default();
        prefs.encrypt_action = true;
        let out = prepare_outgoing("PRIVMSG", "\u{1}ACTION hi\u{1}", Some("secret123"), &prefs).unwrap();
        assert!(out.encrypted);
        assert!(out.wire.starts_with("\u{1}ACTION +OK "));
        assert!(out.wire.ends_with('\u{1}'));
        assert_eq!(out.echo, "\u{1}ACTION hi\u{1}");
        assert!(out.key.is_none());
    }

    #[test]
    fn fish_notice_starting_with_dh_stays_clear() {
        let mut prefs = FishPrefs::default();
        prefs.encrypt_notice = true;
        let out = prepare_outgoing("NOTICE", "DH1080_INIT abc", Some("secret123"), &prefs).unwrap();
        assert!(!out.encrypted);
    }

    #[test]
    fn fish_incoming_mark_and_action_frame() {
        let cipher = FishCipher::new("secret123");
        let enc = cipher.encrypt("hi").unwrap();
        let mut prefs = FishPrefs::default();
        prefs.mark_incoming = 2;
        let (text, encrypted, action) = reveal_fish_text(&enc, Some("secret123"), &prefs);
        assert!(encrypted);
        assert!(!action);
        assert!(text.starts_with(FISH_MARK));
        assert!(text.ends_with("hi"));
        let wrapped = format!("\u{1}ACTION {enc}\u{1}");
        let (inner, encrypted, action) = reveal_fish_text(&wrapped, Some("secret123"), &prefs);
        assert!(encrypted && action);
        assert!(inner.contains("hi"));
        prefs.process_incoming = false;
        let (raw, encrypted, _) = reveal_fish_text(&enc, Some("secret123"), &prefs);
        assert!(!encrypted);
        assert_eq!(raw, enc);
    }

    #[test]
    fn fish_command_parts_take_notice_and_topic_only() {
        assert!(fish_command_parts("PRIVMSG #c :hi").is_none());
        assert_eq!(fish_command_parts("NOTICE bob :hi").unwrap().2, "hi");
        assert_eq!(fish_command_parts("TOPIC #c :new").unwrap().1, "#c");
        assert!(fish_command_parts("TOPIC #c").is_none());
    }

    #[test]
    fn incoming_topic_decrypts_even_when_encrypt_topic_is_off() {
        let key = "secret123";
        let enc_topic = crate::FishCipher::new(key)
            .encrypt("welcome to #my-chat")
            .unwrap();
        assert!(enc_topic.starts_with("+OK "));

        let in_prefs = FishPrefs::default();
        assert!(!in_prefs.encrypt_topic);
        assert!(in_prefs.process_incoming);

        let (plain, is_enc, _) = reveal_fish_text(&enc_topic, Some(key), &in_prefs);
        assert!(is_enc);
        assert_eq!(plain, "welcome to #my-chat");

        let mut off_prefs = FishPrefs::default();
        off_prefs.process_incoming = false;
        let (raw, is_enc_off, _) = reveal_fish_text(&enc_topic, Some(key), &off_prefs);
        assert!(!is_enc_off);
        assert_eq!(raw, enc_topic);
    }
}

#[cfg(test)]
mod fingerprint_tests {
    use super::{parse_fingerprint, PinnedCertificate};
    use std::sync::Arc;
    use rustls::client::danger::ServerCertVerifier;
    use rustls::pki_types::{CertificateDer, ServerName, UnixTime};

    #[test]
    fn pinned_verifier_accepts_only_the_pinned_certificate() {
        let good = b"certificate bytes".to_vec();
        let digest = <sha2::Sha256 as sha2::Digest>::digest(&good);
        let mut pin = [0u8; 32];
        pin.copy_from_slice(&digest);
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let verifier = PinnedCertificate::new(Some(pin), false, false, provider);
        let name = ServerName::try_from("irc.example.org").unwrap();
        let now = UnixTime::now();
        let cert = CertificateDer::from(good);
        assert!(verifier.verify_server_cert(&cert, &[], &name, &[], now).is_ok());
        let other = CertificateDer::from(b"another certificate".to_vec());
        assert!(verifier.verify_server_cert(&other, &[], &name, &[], now).is_err());
    }

    #[test]
    fn strict_verifier_refuses_garbage_certificates() {
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let verifier = PinnedCertificate::new(None, true, true, provider);
        let name = ServerName::try_from("irc.example.org").unwrap();
        let now = UnixTime::now();
        let junk = CertificateDer::from(b"not a certificate".to_vec());
        assert!(verifier.verify_server_cert(&junk, &[], &name, &[], now).is_err());
    }

    #[test]
    fn fingerprints_are_parsed_with_or_without_separators() {
        let hex = "ab".repeat(32);
        let spaced: String = hex.as_bytes().chunks(2).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join(":");
        assert_eq!(parse_fingerprint(&hex).unwrap(), [0xab; 32]);
        assert_eq!(parse_fingerprint(&spaced).unwrap(), [0xab; 32]);
        assert!(parse_fingerprint("abc").is_err());
        assert!(parse_fingerprint(&"zz".repeat(32)).is_err());
    }

    #[test]
    fn parse_server_time_handles_utf8_and_extreme_years_without_panicking() {
        assert_eq!(super::parse_server_time("2026-11-22T10:00:00.1€Z"), None);
        assert_eq!(super::parse_server_time("99999999999999999-01-01T00:00:00Z"), None);
        assert_eq!(super::parse_server_time("2026-11-22T10:00:00.25Z"), Some(1_795_341_600_250));
    }

    #[tokio::test]
    async fn ircv3_batch_chathistory_multiline_redact_markread_metadata_rename_bouncer() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        use std::time::Duration;
        use crate::connection::event::IrcEvent;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut client, mut rx) = super::tests::local_client(listener.local_addr().unwrap().port());
        client.connect().await.unwrap();
        let (socket, _) = listener.accept().await.unwrap();
        let (read, mut write) = socket.into_split();
        let mut lines = BufReader::new(read).lines();

        let caps = "batch draft/chathistory draft/event-playback draft/message-redaction draft/read-marker draft/channel-rename draft/multiline draft/metadata-2=max-subs=5 soju.im/bouncer-networks";
        write.write_all(format!(":s CAP * LS :{caps}\r\n").as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(5), lines.next_line()).await.unwrap().unwrap().unwrap();
            if line.starts_with("CAP REQ ") {
                let ack = line.replace("CAP REQ", ":s CAP * ACK");
                write.write_all(format!("{ack}\r\n").as_bytes()).await.unwrap();
            } else if line == "CAP END" {
                break;
            }
        }
        write.write_all(concat!(
            ":s 001 tester :Welcome\r\n",
            ":s METADATA Alice display-name * :Alice W.\r\n",
            ":s 766 me Alice color :Key not set\r\n",
            "@draft/chathistory-end :s BATCH +ch1 chathistory #room\r\n",
            "@batch=ch1;msgid=m1;time=2026-01-01T00:00:01.000Z :Alice!u@h PRIVMSG #room :hello\r\n",
            "@batch=ch1;msgid=m2;time=2026-01-01T00:00:02.000Z;+draft/reply=m1;+react=🔥 :Bob!u@h TAGMSG #room\r\n",
            "@batch=ch1 :s BATCH +ml1 draft/multiline #room\r\n",
            "@batch=ml1;msgid=m3;time=2026-01-01T00:00:03.000Z :Alice!u@h PRIVMSG #room :partA\r\n",
            "@batch=ml1;draft/multiline-concat :Alice!u@h PRIVMSG #room :partB\r\n",
            "@batch=ml1 :Alice!u@h PRIVMSG #room :line2\r\n",
            ":s BATCH -ml1\r\n",
            "@batch=ch1 :Bob!u@h REDACT #room m1 :typo\r\n",
            ":s BATCH -ch1\r\n",
            ":Alice!u@h REDACT #room m3 :oops\r\n",
            ":s MARKREAD #room timestamp=2026-01-01T00:00:05.000Z\r\n",
            ":Alice!u@h RENAME #room #newroom :moved\r\n",
            ":s BOUNCER NETWORK 42 name=OFTC;host=irc.oftc.net;state=connected\r\n",
            "PING :done\r\n",
        ).as_bytes()).await.unwrap();

        loop {
            let line = tokio::time::timeout(Duration::from_secs(5), lines.next_line()).await.unwrap().unwrap().unwrap();
            if line.starts_with("PONG") {
                break;
            }
        }

        let mut events = Vec::new();
        while let Ok(ev) = rx.try_recv() {
            events.push(ev);
        }
        assert!(events.iter().any(|e| matches!(e, IrcEvent::Metadata { target, key, value: Some(v), .. } if target == "Alice" && key == "display-name" && v == "Alice W.")));
        assert!(events.iter().any(|e| matches!(e, IrcEvent::Metadata { target, key, value: None, .. } if target == "Alice" && key == "color")));
        assert!(events.iter().any(|e| matches!(e, IrcEvent::HistoryBatch { target, end_of_history: true, items, .. } if target == "#room" && items.len() == 2 && items[0].redacted && items[0].redact_reason.as_deref() == Some("typo") && items[0].reactions.contains_key("🔥") && items[1].text == "partApartB\nline2")));
        assert!(events.iter().any(|e| matches!(e, IrcEvent::Redacted { target, msgid, reason: Some(r), .. } if target == "#room" && msgid == "m3" && r == "oops")));
        assert!(events.iter().any(|e| matches!(e, IrcEvent::ReadMarker { target, timestamp, .. } if target == "#room" && *timestamp > 0)));
        assert!(events.iter().any(|e| matches!(e, IrcEvent::ChannelRename { old_name, new_name, .. } if old_name == "#room" && new_name == "#newroom")));
        assert!(events.iter().any(|e| matches!(e, IrcEvent::BouncerNetwork { netid, removed: false, attrs, .. } if netid == "42" && attrs.get("name").map(String::as_str) == Some("OFTC"))));
    }
}

#[cfg(test)]
mod send_pace_tests {
    use super::{SendPace, SEND_GAP};
    use std::time::Duration;

    #[test]
    fn five_lines_go_at_once_then_one_per_gap() {
        let t0 = tokio::time::Instant::now();
        let mut pace = SendPace::new(t0);
        let waits: Vec<Duration> = (0..7).map(|_| pace.next(t0) - t0).collect();
        let z = Duration::ZERO;
        assert_eq!(waits, [z, z, z, z, z, SEND_GAP, SEND_GAP * 2]);
        // A quiet minute gives the burst back, but no more than one burst.
        let later = t0 + SEND_GAP * 60;
        let waits: Vec<Duration> = (0..6).map(|_| pace.next(later) - later).collect();
        assert_eq!(waits, [z, z, z, z, z, SEND_GAP]);
    }
}
