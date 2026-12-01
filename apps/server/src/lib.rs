mod config;
mod games;
mod rooms;
mod voice;

use axum::{
    Router,
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, Uri},
    response::Response,
    routing::get,
};
pub use config::Config;
use futures_util::SinkExt;
use protocol::{
    ClientMessage, DesktopUpdateFinishStatus, DesktopUpdateStatus, ErrorCode, PROTOCOL_VERSION,
    ServerMessage, VoiceError,
};
use serde::Deserialize;
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tokio::sync::{mpsc, watch};
use tokio::time::Instant;
pub use voice::VoiceConfig;

pub(crate) const QUEUE_CAPACITY: usize = 64;
const _: () = assert!(QUEUE_CAPACITY >= 2);
const DESKTOP_UPDATE_RECONNECT: u16 = 1012;

fn next_connection_id() -> u64 {
    static NEXT_CONNECTION: AtomicU64 = AtomicU64::new(1);
    NEXT_CONNECTION.fetch_add(1, Ordering::Relaxed)
}

#[derive(Clone)]
struct AppState {
    registry: rooms::Registry,
    config: Config,
}

pub fn app(config: Config) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/ws", get(upgrade))
        .with_state(AppState {
            registry: rooms::Registry::new(config.clone()),
            config,
        })
}

fn origin_allowed(headers: &HeaderMap, allowed: &[String]) -> bool {
    let Some(origin) = headers.get("origin") else {
        return true;
    };
    if headers.get_all("origin").iter().count() != 1 {
        return false;
    }
    let Ok(origin) = origin.to_str() else {
        return false;
    };
    if origin.eq_ignore_ascii_case("null") {
        return false;
    }
    if allowed.iter().any(|entry| entry == origin) {
        return true;
    }
    let Some(host) = headers.get("host").and_then(|host| host.to_str().ok()) else {
        return false;
    };
    origin.parse::<Uri>().is_ok_and(|uri| {
        matches!(uri.scheme_str(), Some("http" | "https"))
            && uri
                .authority()
                .is_some_and(|authority| authority.as_str().eq_ignore_ascii_case(host))
            && (uri.path().is_empty() || uri.path() == "/")
            && uri.query().is_none()
    })
}

async fn upgrade(
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, StatusCode> {
    if !origin_allowed(&headers, &state.config.allowed_origins) {
        return Err(StatusCode::FORBIDDEN);
    }
    // Reserve the ID before the client can send frames on the upgraded connection.
    let id = next_connection_id();
    Ok(ws
        .max_message_size(state.config.max_message_bytes)
        .max_frame_size(state.config.max_message_bytes)
        .on_upgrade(move |socket| handle_socket(socket, state, id)))
}

#[derive(Clone)]
pub(crate) struct Peer {
    id: u64,
    outgoing: mpsc::Sender<ServerMessage>,
    shutdown: watch::Sender<Option<u16>>,
}

impl Peer {
    fn send(&self, message: ServerMessage) {
        // A slow client must not grow a queue or block the whole room.
        if self.outgoing.try_send(message).is_err() {
            self.close();
        }
    }

    fn close(&self) {
        let _ = self.shutdown.send(Some(1013));
    }

    fn reconnect_for_desktop_update(&self) {
        let _ = self.shutdown.send(Some(DESKTOP_UPDATE_RECONNECT));
    }

    fn replace(&self) {
        let _ = self.shutdown.send(Some(4001));
    }
}

#[derive(Deserialize)]
struct Version {
    v: u32,
}

fn error(code: ErrorCode) -> ServerMessage {
    error_v(code, PROTOCOL_VERSION)
}

fn error_v(code: ErrorCode, v: u32) -> ServerMessage {
    ServerMessage::Error {
        v,
        code,
        message: match code {
            ErrorCode::UnsupportedVersion => "Unsupported protocol version",
            ErrorCode::InvalidMessage => "Invalid message",
            ErrorCode::RoomNotFound => "Room not found",
            ErrorCode::NicknameTaken => "Nickname already taken",
            ErrorCode::InvalidNickname => "Invalid nickname",
            ErrorCode::InvalidToken => "Invalid session",
            ErrorCode::AlreadyInRoom => "Already in a room",
            ErrorCode::NotInRoom => "Not in a room",
            ErrorCode::NotHost => "Only the host can do this",
            ErrorCode::WrongPhase => "Action unavailable in this phase",
            ErrorCode::NotEnoughPlayers => "Not enough players",
            ErrorCode::NoFreeSeat => "No free player seat",
            ErrorCode::InvalidSettings => "Thiết lập trò chơi không hợp lệ",
            ErrorCode::GameUnavailable => "Trò chơi chưa sẵn sàng",
            ErrorCode::IllegalAction => "Action is not allowed",
            ErrorCode::ServerBusy => "Server capacity reached",
        }
        .into(),
    }
}

fn parse_message(text: &str) -> Result<ClientMessage, (ErrorCode, u32)> {
    let version = serde_json::from_str::<Version>(text)
        .map_err(|_| (ErrorCode::InvalidMessage, PROTOCOL_VERSION))?;
    let message = serde_json::from_str(text);
    if version.v != PROTOCOL_VERSION {
        // Keep this handshake readable by desktop clients that need a protocol update.
        return match message {
            Ok(
                request @ (ClientMessage::PrepareDesktopUpdate { .. }
                | ClientMessage::FinishDesktopUpdate { .. }),
            ) => Ok(request),
            _ => Err((ErrorCode::UnsupportedVersion, version.v)),
        };
    }
    message.map_err(|_| (ErrorCode::InvalidMessage, PROTOCOL_VERSION))
}

fn missing_desktop_membership(message: &ClientMessage) -> Option<ServerMessage> {
    match *message {
        ClientMessage::PrepareDesktopUpdate { v, nonce, .. } => {
            Some(ServerMessage::DesktopUpdatePrepared {
                v,
                nonce,
                status: DesktopUpdateStatus::NoMembership,
            })
        }
        ClientMessage::FinishDesktopUpdate { v, nonce, .. } => {
            Some(ServerMessage::DesktopUpdateFinished {
                v,
                nonce,
                status: DesktopUpdateFinishStatus::NoMembership,
            })
        }
        _ => None,
    }
}

async fn handle_socket(mut socket: WebSocket, state: AppState, id: u64) {
    let (outgoing, mut receiver) = mpsc::channel(QUEUE_CAPACITY);
    let (shutdown, mut closed) = watch::channel(None);
    let peer = Peer {
        id,
        outgoing,
        shutdown,
    };
    let mut room = None;
    let heartbeat = state.config.voice.is_some();
    let mut heartbeat_due = Instant::now() + Duration::from_secs(20);
    let mut awaiting_pong = false;
    let mut heartbeat_nonce = 0_u64;
    loop {
        tokio::select! {
            biased;
            _ = closed.changed() => break,
            _ = tokio::time::sleep_until(heartbeat_due), if heartbeat => {
                if awaiting_pong { break; }
                heartbeat_nonce = heartbeat_nonce.wrapping_add(1);
                let ping = Message::Ping(heartbeat_nonce.to_be_bytes().to_vec().into());
                if !matches!(tokio::time::timeout(Duration::from_secs(5), socket.send(ping)).await, Ok(Ok(()))) {
                    break;
                }
                awaiting_pong = true;
                heartbeat_due = Instant::now() + Duration::from_secs(20);
            }
            outgoing = receiver.recv() => {
                let Some(outgoing) = outgoing else { break; };
                let Ok(text) = serde_json::to_string(&outgoing) else { break; };
                tokio::select! {
                    biased;
                    _ = closed.changed() => break,
                        _ = tokio::time::sleep(Duration::from_secs(5)), if heartbeat => break,
                    result = socket.send(Message::Text(text.into())) => { if result.is_err() { break; } }
                }
            }
            frame = socket.recv() => {
                let message = match frame {
                    Some(Ok(Message::Text(text))) => match parse_message(&text) {
                        Ok(message) => message,
                        Err((code, v)) => { peer.send(error_v(code, v)); continue; }
                    },
                    Some(Ok(Message::Binary(_))) => { peer.send(error(ErrorCode::InvalidMessage)); continue; }
                    Some(Ok(Message::Pong(bytes))) => {
                        if bytes.as_ref() == heartbeat_nonce.to_be_bytes() { awaiting_pong = false; }
                        continue;
                    }
                    Some(Ok(Message::Ping(_))) => continue,
                    _ => break,
                };
                if let ClientMessage::Ping { nonce, .. } = message {
                    peer.send(ServerMessage::Pong { v: PROTOCOL_VERSION, nonce });
                    continue;
                }
                let desktop_room = match &message {
                    ClientMessage::PrepareDesktopUpdate { room_code, .. } => Some(room.clone().or_else(|| state.registry.find(room_code))),
                    ClientMessage::FinishDesktopUpdate { room_code, .. } => Some(state.registry.find(room_code)),
                    _ => None,
                };
                if let Some(target) = desktop_room {
                    if let Some(sender) = target {
                        rooms::request(&sender, &peer, message).await;
                    } else if let Some(reply) = missing_desktop_membership(&message) {
                        peer.send(reply);
                    }
                    continue;
                }
                let voice = match &message {
                    ClientMessage::VoiceToken { nonce, .. } => Some(rooms::VoiceRequest::Token(*nonce)),
                    ClientMessage::VoiceLeave { nonce, .. } => Some(rooms::VoiceRequest::Leave(*nonce)),
                    _ => None,
                };
                if let Some(request) = voice {
                    let response = match &room {
                        Some(sender) => rooms::request_voice(sender, peer.id, request).await,
                        None => request.error(VoiceError::NotInRoom),
                    };
                    peer.send(response);
                    continue;
                }
                let entering = matches!(message, ClientMessage::CreateRoom { .. } | ClientMessage::JoinRoom { .. } | ClientMessage::RejoinRoom { .. });
                if entering && room.is_some() { peer.send(error(ErrorCode::AlreadyInRoom)); continue; }
                let target = match &message {
                    ClientMessage::CreateRoom { nickname, game, .. } => state.registry.create(nickname, *game),
                    ClientMessage::JoinRoom { room_code, .. } | ClientMessage::RejoinRoom { room_code, .. } => state.registry.find(room_code).ok_or(ErrorCode::RoomNotFound),
                    ClientMessage::TablePresence { .. } if room.is_none() => continue,
                    _ => room.clone().ok_or(ErrorCode::NotInRoom),
                };
                match target {
                    Ok(sender) => {
                        room = if rooms::request(&sender, &peer, message).await { Some(sender) } else { None };
                    }
                    Err(code) => peer.send(error(code)),
                }
            }
        }
    }
    if let Some(room) = room {
        let _ = room
            .send(rooms::Command::Disconnect {
                connection_id: peer.id,
            })
            .await;
    }
    let close_code = *closed.borrow();
    let _ = tokio::time::timeout(state.config.offline_timeout, async {
        if let Some(code) = close_code {
            let _ = socket
                .send(Message::Close(Some(axum::extract::ws::CloseFrame {
                    code,
                    reason: match code {
                        4001 => "Session replaced",
                        DESKTOP_UPDATE_RECONNECT => "Reconnect before preparing a desktop update",
                        _ => "Client too slow",
                    }
                    .into(),
                })))
                .await;
        }
        let _ = socket.close().await;
    })
    .await;
}
