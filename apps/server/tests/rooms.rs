mod support;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use server::Config;
use std::time::Duration;
use support::TestServer;
use tokio_tungstenite::{
    connect_async,
    tungstenite::{self, Message, client::IntoClientRequest},
};

fn member<'a>(room: &'a Value, id: &str) -> &'a Value {
    room["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["id"] == id)
        .unwrap()
}
fn code(joined: &Value) -> &str {
    joined["room_code"].as_str().unwrap()
}
fn you(joined: &Value) -> &str {
    joined["room"]["you"].as_str().unwrap()
}

#[tokio::test(start_paused = true)]
async fn joining_validates_names_sessions_and_membership() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("  Hân  ").await;
    assert_eq!(joined["room"]["game"], "bang");
    assert_eq!(joined["room"]["min_players"], 4);
    assert_eq!(joined["room"]["max_players"], 7);
    let room_code = code(&joined);
    assert_eq!(room_code.len(), 5);
    assert!(
        room_code
            .bytes()
            .all(|c| b"23456789ABCDEFGHJKMNPQRSTUVWXYZ".contains(&c))
    );
    assert_eq!(joined["token"].as_str().unwrap().len(), 32);
    assert_eq!(member(&joined["room"], you(&joined))["nickname"], "Hân");
    assert_eq!(joined["room"]["host"], you(&joined));
    let mut guest = server.connect().await;
    for name in ["", "   ", "a\nb", &"ắ".repeat(21)] {
        guest
            .send(json!({"type":"join_room","room_code":room_code,"nickname":name}))
            .await;
        guest.error("invalid_nickname").await;
    }
    guest
        .send(json!({"type":"join_room","room_code":room_code,"nickname":"hÂN"}))
        .await;
    guest.error("nickname_taken").await;
    guest
        .send(json!({"type":"join_room","room_code":"not-a-code","nickname":"B"}))
        .await;
    guest.error("room_not_found").await;
    for token in ["bad", "00000000000000000000000000000000"] {
        guest
            .send(json!({"type":"rejoin_room","room_code":room_code,"token":token}))
            .await;
        guest.error("invalid_token").await;
    }
    guest.send(json!({"type":"take_seat"})).await;
    guest.error("not_in_room").await;
    guest
        .send(json!({"type":"join_room","room_code":room_code.to_lowercase(),"nickname":"B"}))
        .await;
    let other = guest.until("joined").await;
    assert_eq!(other["room"]["game"], joined["room"]["game"]);
    assert_eq!(member(&other["room"], you(&other))["role"], "player");
    assert_ne!(other["token"], joined["token"]);
    let snapshot = host
        .state(|room| room["members"].as_array().unwrap().len() == 2)
        .await;
    assert_eq!(snapshot["game"], "bang");
    assert_eq!(snapshot["you"], you(&joined));
    assert!(
        !snapshot
            .to_string()
            .contains(other["token"].as_str().unwrap())
    );
    assert!(
        !snapshot
            .to_string()
            .contains(joined["token"].as_str().unwrap())
    );
    host.send(json!({"type":"create_room","game":"bang","nickname":"Other"}))
        .await;
    host.error("already_in_room").await;
    guest.send(json!({"type":"leave_room"})).await;
    guest.until("left").await;
    guest
        .send(json!({"type":"rejoin_room","room_code":room_code,"token":other["token"]}))
        .await;
    guest.error("invalid_token").await;
    guest.send(json!({"type":"ping","nonce":7})).await;
    assert_eq!(guest.until("pong").await["nonce"], 7);
}

#[tokio::test(start_paused = true)]
async fn seats_game_lifecycle_and_host_permissions() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let room_code = code(&joined);
    host.send(json!({"type":"start_game"})).await;
    host.error("not_enough_players").await;
    host.send(json!({"type":"end_game"})).await;
    host.error("wrong_phase").await;
    let mut guests = Vec::new();
    for i in 1..=7 {
        let (client, data) = server.join(room_code, &format!("P{i}")).await;
        assert_eq!(
            member(&data["room"], you(&data))["role"],
            if i < 7 { "player" } else { "spectator" }
        );
        guests.push(client);
    }
    guests[0].send(json!({"type":"start_game"})).await;
    guests[0].error("not_host").await;
    guests[6].send(json!({"type":"take_seat"})).await;
    guests[6].error("no_free_seat").await;
    host.send(json!({"type":"start_game"})).await;
    host.state(|room| room["phase"] == "playing").await;
    host.send(json!({"type":"start_game"})).await;
    host.error("wrong_phase").await;
    let (mut spectator, data) = server.join(room_code, "Late").await;
    assert_eq!(member(&data["room"], you(&data))["role"], "spectator");
    spectator.send(json!({"type":"take_seat"})).await;
    spectator.error("wrong_phase").await;
    spectator.send(json!({"type":"end_game"})).await;
    spectator.error("not_host").await;
    host.send(json!({"type":"end_game"})).await;
    let waiting = host.state(|room| room["phase"] == "waiting").await;
    assert!(
        waiting["members"]
            .as_array()
            .unwrap()
            .iter()
            .all(|m| m["role"] == "spectator")
    );
    host.send(json!({"type":"start_game"})).await;
    host.error("not_enough_players").await;
    host.send(json!({"type":"take_seat"})).await;
    host.state(|room| member(room, you(&joined))["role"] == "player")
        .await;
    guests[1].send(json!({"type":"take_seat"})).await;
    let state = guests[1]
        .state(|room| member(room, "3")["role"] == "player")
        .await;
    assert_eq!(state["you"], "3");
    host.send(json!({"type":"leave_room"})).await;
    host.until("left").await;
    // P1 joined earlier but is a spectator, so the online player P2 inherits.
    guests[1].state(|room| room["host"] == "3").await;
    spectator.send(json!({"type":"take_seat"})).await;
    spectator
        .state(|room| member(room, you(&data))["role"] == "player")
        .await;
}

#[tokio::test(start_paused = true)]
async fn rejoin_preserves_identity_and_closes_the_previous_connection() {
    let server = TestServer::new(Config::default()).await;
    let (mut original, joined) = server.create("Host").await;
    let (mut observer, _) = server.join(code(&joined), "Observer").await;
    original.disconnect().await;
    observer
        .state(|room| member(room, you(&joined))["online"] == false)
        .await;
    tokio::time::advance(Duration::from_secs(59)).await;
    let mut restored = server.connect().await;
    restored
        .send(json!({"type":"rejoin_room","room_code":code(&joined),"token":joined["token"]}))
        .await;
    let rejoined = restored.until("joined").await;
    assert_eq!(rejoined["token"], joined["token"]);
    assert_eq!(rejoined["room"]["game"], "bang");
    assert_eq!(you(&rejoined), you(&joined));
    assert_eq!(member(&rejoined["room"], you(&joined))["role"], "player");
    observer
        .state(|room| member(room, you(&joined))["online"] == true)
        .await;
    let mut replacement = server.connect().await;
    replacement
        .send(json!({"type":"rejoin_room","room_code":code(&joined),"token":joined["token"]}))
        .await;
    assert_eq!(you(&replacement.until("joined").await), you(&joined));
    loop {
        match restored.0.next().await.unwrap().unwrap() {
            Message::Close(frame) => {
                assert_eq!(
                    frame.unwrap().code,
                    tungstenite::protocol::frame::coding::CloseCode::Library(4001)
                );
                break;
            }
            Message::Text(_) => {}
            other => panic!("Unexpected frame: {other:?}"),
        }
    }
    observer
        .state(|room| member(room, you(&joined))["online"] == true)
        .await;
    tokio::time::advance(Duration::from_secs(61)).await;
    replacement.send(json!({"type":"start_game"})).await;
    replacement.error("not_enough_players").await;
    replacement.send(json!({"type":"ping","nonce":42})).await;
    assert_eq!(replacement.until("pong").await["nonce"], 42);
}

#[tokio::test(start_paused = true)]
async fn a_host_can_start_with_a_disconnected_waiting_player_who_can_still_rejoin() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let room_code = code(&joined);
    let (mut guest, player) = server.join(room_code, "Updating").await;
    let (_second, _) = server.join(room_code, "Second").await;
    let (_third, _) = server.join(room_code, "Third").await;
    host.state(|room| room["members"].as_array().unwrap().len() == 4)
        .await;
    guest.disconnect().await;
    host.state(|room| member(room, you(&player))["online"] == false)
        .await;
    host.send(json!({"type":"start_game"})).await;
    let started = host.until("game_started").await;
    assert!(
        started["seats"]
            .as_array()
            .unwrap()
            .iter()
            .any(|seat| seat["member_id"] == you(&player))
    );

    let mut restored = server.connect().await;
    restored
        .send(json!({"type":"rejoin_room","room_code":room_code,"token":player["token"]}))
        .await;
    let rejoined = restored.until("joined").await;
    assert_eq!(you(&rejoined), you(&player));
    assert_eq!(rejoined["room"]["phase"], "playing");
}

#[tokio::test(start_paused = true)]
async fn desktop_update_and_a_remote_host_start_are_serialized() {
    for prepare_first in [true, false] {
        let server = TestServer::new(Config::default()).await;
        let (mut host, joined) = server.create("Host").await;
        let room_code = code(&joined);
        let (mut guest, player) = server.join(room_code, "Updating").await;
        let mut other_players = Vec::new();
        for name in ["Second", "Third", "Fourth"] {
            other_players.push(server.join(room_code, name).await.0);
        }
        let update_id = "ab".repeat(16);
        let prepare = json!({"type":"prepare_desktop_update","room_code":room_code,"token":player["token"],"nonce":42,"desktop_update_id":update_id,"target_version":"0.2.0"});
        if prepare_first {
            guest.send(prepare.clone()).await;
            let ack = guest.until("desktop_update_prepared").await;
            assert_eq!(ack["nonce"], 42);
            assert_eq!(ack["status"], "ready");
            let waiting = guest
                .state(|room| member(room, you(&player))["role"] == "spectator")
                .await;
            assert_eq!(waiting["phase"], "waiting");
            guest.send(json!({"type":"take_seat"})).await;
            guest.error("wrong_phase").await;
            let mut early = server.connect().await;
            early.send(json!({"type":"rejoin_room","room_code":room_code,"token":player["token"],"desktop_update_id":update_id})).await;
            let premature = early.until("joined").await;
            assert_eq!(
                member(&premature["room"], you(&player))["role"],
                "spectator"
            );
            early.send(json!({"type":"finish_desktop_update","room_code":room_code,"token":player["token"],"nonce":43,"desktop_update_id":update_id,"target_version":"0.2.0","outcome":{"type":"installed","version":"0.1.0"}})).await;
            assert_eq!(
                early.until("desktop_update_finished").await["status"],
                "version_pending"
            );
            guest = early;
        }
        host.send(json!({"type":"start_game"})).await;
        let started = host.until("game_started").await;
        let seats = started["seats"].as_array().unwrap();
        assert_eq!(seats.len(), if prepare_first { 4 } else { 5 });
        assert_eq!(
            seats.iter().any(|seat| seat["member_id"] == you(&player)),
            !prepare_first
        );

        if prepare_first {
            let spectator = guest.until("game_started").await;
            assert_eq!(spectator["view"]["payload"]["perspective"], "spectator");
            guest.disconnect().await;
            host.state(|room| member(room, you(&player))["online"] == false)
                .await;
            tokio::time::advance(Duration::from_secs(61)).await;
            let mut restored = server.connect().await;
            restored.send(json!({"type":"finish_desktop_update","room_code":room_code,"token":player["token"],"nonce":44,"desktop_update_id":update_id,"target_version":"0.2.0","outcome":{"type":"installed","version":"0.2.0"}})).await;
            assert_eq!(
                restored.until("desktop_update_finished").await["status"],
                "finished"
            );
            restored
                .send(json!({"type":"rejoin_room","room_code":room_code,"token":player["token"]}))
                .await;
            let rejoined = restored.until("joined").await;
            assert_eq!(rejoined["token"], player["token"]);
            assert_eq!(you(&rejoined), you(&player));
            assert_eq!(member(&rejoined["room"], you(&player))["role"], "spectator");
            assert_eq!(
                rejoined["game"]["view"]["payload"]["perspective"],
                "spectator"
            );
            restored.send(json!({"type":"game_action","action":{"game":"bang","payload":bang::Action::EndTurn { discard: vec![] }}})).await;
            restored.error("illegal_action").await;
        } else {
            guest.until("game_started").await;
            let playing = guest.state(|room| room["phase"] == "playing").await;
            assert_eq!(member(&playing, you(&player))["role"], "player");
            guest.send(prepare).await;
            let ack = guest.until("desktop_update_prepared").await;
            assert_eq!(ack["nonce"], 42);
            assert_eq!(ack["status"], "wrong_phase");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_saved_desktop_session_recovers_its_waiting_seat_only_with_the_current_handoff_id() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let room_code = code(&joined);
    let (mut guest, player) = server.join(room_code, "Updating").await;
    let old_id = "ab".repeat(16);
    let current_id = "cd".repeat(16);
    let request = |id: &str| json!({"type":"prepare_desktop_update","room_code":room_code,"token":player["token"],"nonce":42,"desktop_update_id":id,"target_version":"0.2.0"});
    let finish = |id: &str, outcome: Value| json!({"type":"finish_desktop_update","room_code":room_code,"token":player["token"],"nonce":43,"desktop_update_id":id,"target_version":"0.2.0","outcome":outcome});
    let rejoin = json!({"type":"rejoin_room","room_code":room_code,"token":player["token"]});

    let mut lobby = server.connect().await;
    lobby.send(request(&old_id)).await;
    assert_eq!(
        lobby.until("desktop_update_prepared").await["status"],
        "conflict"
    );
    host.send(request(&old_id)).await;
    assert_eq!(
        host.until("desktop_update_prepared").await["status"],
        "conflict"
    );
    guest.disconnect().await;
    host.state(|room| member(room, you(&player))["online"] == false)
        .await;

    let older_version = protocol::PROTOCOL_VERSION - 1;
    let mut older_request = request(&old_id);
    older_request["v"] = json!(older_version);
    lobby
        .0
        .send(Message::Text(older_request.to_string().into()))
        .await
        .unwrap();
    let ack: Value =
        serde_json::from_str(lobby.0.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(
        ack,
        json!({"v":older_version,"type":"desktop_update_prepared","nonce":42,"status":"ready"})
    );
    let mut early = server.connect().await;
    early.send(rejoin.clone()).await;
    let premature = early.until("joined").await;
    assert_eq!(
        member(&premature["room"], you(&player))["role"],
        "spectator"
    );
    early
        .send(finish(
            &old_id,
            json!({"type":"installed","version":"0.1.0"}),
        ))
        .await;
    assert_eq!(
        early.until("desktop_update_finished").await["status"],
        "version_pending"
    );

    let mut cancel = finish(&old_id, json!({"type":"cancelled"}));
    cancel["v"] = json!(older_version);
    lobby
        .0
        .send(Message::Text(cancel.to_string().into()))
        .await
        .unwrap();
    let ack: Value =
        serde_json::from_str(lobby.0.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(
        ack,
        json!({"v":older_version,"type":"desktop_update_finished","nonce":43,"status":"finished"})
    );
    let recovered = early
        .state(|room| member(room, you(&player))["role"] == "player")
        .await;
    assert_eq!(recovered["phase"], "waiting");

    early.send(request(&current_id)).await;
    assert_eq!(
        early.until("desktop_update_prepared").await["status"],
        "ready"
    );
    lobby
        .send(finish(&current_id, json!({"type":"cancelled"})))
        .await;
    assert_eq!(
        lobby.until("desktop_update_finished").await["status"],
        "conflict"
    );
    let mut stale = server.connect().await;
    stale.send(rejoin.clone()).await;
    let joined = stale.until("joined").await;
    assert_eq!(member(&joined["room"], you(&player))["role"], "spectator");
    stale
        .send(finish(&old_id, json!({"type":"cancelled"})))
        .await;
    assert_eq!(
        stale.until("desktop_update_finished").await["status"],
        "finished"
    );
    stale.send(json!({"type":"take_seat"})).await;
    stale.error("wrong_phase").await;

    let mut recovered = server.connect().await;
    recovered
        .send(finish(
            &current_id,
            json!({"type":"installed","version":"0.3.0"}),
        ))
        .await;
    assert_eq!(
        recovered.until("desktop_update_finished").await["status"],
        "finished"
    );
    recovered.send(rejoin).await;
    let joined = recovered.until("joined").await;
    assert_eq!(you(&joined), you(&player));
    assert_eq!(joined["token"], player["token"]);
    assert_eq!(member(&joined["room"], you(&player))["role"], "player");

    let never_prepared = "ef".repeat(16);
    recovered
        .send(finish(&never_prepared, json!({"type":"cancelled"})))
        .await;
    assert_eq!(
        recovered.until("desktop_update_finished").await["status"],
        "finished"
    );
    recovered.send(request(&never_prepared)).await;
    assert_eq!(
        recovered.until("desktop_update_prepared").await["status"],
        "conflict"
    );
}

#[tokio::test(start_paused = true)]
async fn desktop_finish_retires_only_the_requested_marker() {
    let server = TestServer::new(Config::default()).await;
    let (_host, joined) = server.create("Host").await;
    let room_code = code(&joined);
    let (mut guest, player) = server.join(room_code, "Updating").await;
    let mut second_socket = server.connect().await;
    let orphan = "ab".repeat(16);
    let current = "cd".repeat(16);
    let stale = "ef".repeat(16);
    let retry = "12".repeat(16);
    let prepare = |id: &str| json!({"type":"prepare_desktop_update","room_code":room_code,"token":player["token"],"nonce":1,"desktop_update_id":id,"target_version":"0.2.0"});
    let finish = |id: &str, outcome: Value| json!({"type":"finish_desktop_update","room_code":room_code,"token":player["token"],"nonce":2,"desktop_update_id":id,"target_version":"0.2.0","outcome":outcome});

    second_socket
        .send(finish(
            &orphan,
            json!({"type":"installed","version":"0.1.0"}),
        ))
        .await;
    assert_eq!(
        second_socket.until("desktop_update_finished").await["status"],
        "finished"
    );
    guest.send(prepare(&orphan)).await;
    assert_eq!(
        guest.until("desktop_update_prepared").await["status"],
        "conflict"
    );
    guest.send(prepare(&current)).await;
    assert_eq!(
        guest.until("desktop_update_prepared").await["status"],
        "ready"
    );

    let mut newer_socket = server.connect().await;
    newer_socket
        .send(finish(&stale, json!({"type":"cancelled"})))
        .await;
    assert_eq!(
        newer_socket.until("desktop_update_finished").await["status"],
        "finished"
    );
    newer_socket
        .send(finish(
            &current,
            json!({"type":"installed","version":"0.1.0"}),
        ))
        .await;
    assert_eq!(
        newer_socket.until("desktop_update_finished").await["status"],
        "version_pending"
    );
    guest
        .send(finish(&current, json!({"type":"cancelled"})))
        .await;
    assert_eq!(
        guest.until("desktop_update_finished").await["status"],
        "finished"
    );

    for id in [&orphan, &stale, &current] {
        guest.send(prepare(id)).await;
        assert_eq!(
            guest.until("desktop_update_prepared").await["status"],
            "conflict"
        );
    }
    guest.send(prepare(&retry)).await;
    assert_eq!(
        guest.until("desktop_update_prepared").await["status"],
        "ready"
    );
    guest.disconnect().await;
    let mut replacement = server.connect().await;
    replacement
        .send(finish(&retry, json!({"type":"cancelled"})))
        .await;
    assert_eq!(
        replacement.until("desktop_update_finished").await["status"],
        "finished"
    );
    replacement.send(json!({"type":"take_seat"})).await;
    replacement.error("not_in_room").await;
    replacement
        .send(json!({"type":"rejoin_room","room_code":room_code,"token":player["token"]}))
        .await;
    let resumed = replacement.until("joined").await;
    assert_eq!(you(&resumed), you(&player));
    assert_eq!(member(&resumed["room"], you(&player))["role"], "player");
    replacement.send(json!({"type":"take_seat"})).await;
    replacement.send(json!({"type":"ping","nonce":3})).await;
    assert_eq!(replacement.until("pong").await["nonce"], 3);
}

#[tokio::test(start_paused = true)]
async fn desktop_retirement_rollover_fences_existing_sockets_and_can_reconnect() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let room_code = code(&joined);
    let (mut member_socket, member_joined) = server.join(room_code, "Updating").await;
    let mut late_socket = server.connect().await;
    // Ensure this socket has a server-side connection ID before the rollover.
    late_socket.send(json!({"type":"ping","nonce":1})).await;
    late_socket.until("pong").await;
    let mut finisher = server.connect().await;
    let marker = |number: u32| format!("{number:032x}");
    let prepare = |id: &str| json!({"type":"prepare_desktop_update","room_code":room_code,"token":member_joined["token"],"nonce":1,"desktop_update_id":id,"target_version":"0.2.0"});
    let finish = |id: &str| json!({"type":"finish_desktop_update","room_code":room_code,"token":member_joined["token"],"nonce":2,"desktop_update_id":id,"target_version":"0.2.0","outcome":{"type":"cancelled"}});

    for number in 0..64 {
        finisher.send(finish(&marker(number))).await;
        assert_eq!(
            finisher.until("desktop_update_finished").await["status"],
            "finished"
        );
    }
    finisher.send(finish(&marker(0))).await;
    assert_eq!(
        finisher.until("desktop_update_finished").await["status"],
        "finished"
    );
    let active = marker(65);
    member_socket.send(prepare(&active)).await;
    assert_eq!(
        member_socket.until("desktop_update_prepared").await["status"],
        "ready"
    );

    finisher.send(finish(&marker(64))).await;
    assert_eq!(
        finisher.until("desktop_update_finished").await["status"],
        "finished"
    );
    member_socket.send(prepare(&active)).await;
    assert_eq!(
        member_socket.until("desktop_update_prepared").await["status"],
        "ready"
    );
    member_socket.send(finish(&active)).await;
    assert_eq!(
        member_socket.until("desktop_update_finished").await["status"],
        "finished"
    );
    member_socket.disconnect().await;
    host.state(|room| {
        room["members"]
            .as_array()
            .unwrap()
            .iter()
            .any(|member| member["id"] == you(&member_joined) && member["online"] == false)
    })
    .await;

    late_socket.send(prepare(&marker(0))).await;
    let Message::Close(Some(frame)) = late_socket.0.next().await.unwrap().unwrap() else {
        panic!("A socket from the retired generation must reconnect before prepare");
    };
    assert_eq!(u16::from(frame.code), 1012);

    let mut fresh = server.connect().await;
    fresh
        .send(json!({"type":"rejoin_room","room_code":room_code,"token":member_joined["token"]}))
        .await;
    let rejoined = fresh.until("joined").await;
    assert_eq!(rejoined["token"], member_joined["token"]);
    assert_eq!(you(&rejoined), you(&member_joined));
    assert_eq!(
        member(&rejoined["room"], you(&member_joined))["role"],
        "player"
    );

    let retry = marker(66);
    fresh.send(prepare(&retry)).await;
    assert_eq!(
        fresh.until("desktop_update_prepared").await["status"],
        "ready"
    );
    for number in 0..65 {
        finisher.send(finish(&marker(number))).await;
        assert_eq!(
            finisher.until("desktop_update_finished").await["status"],
            "finished"
        );
    }
    finisher.send(finish(&retry)).await;
    assert_eq!(
        finisher.until("desktop_update_finished").await["status"],
        "conflict"
    );
    fresh.send(prepare(&retry)).await;
    assert_eq!(
        fresh.until("desktop_update_prepared").await["status"],
        "ready"
    );
    fresh.send(finish(&retry)).await;
    assert_eq!(
        fresh.until("desktop_update_finished").await["status"],
        "finished"
    );
    fresh.send(prepare(&marker(67))).await;
    assert_eq!(
        fresh.until("desktop_update_prepared").await["status"],
        "ready"
    );
}

#[tokio::test(start_paused = true)]
async fn host_can_transfer_host_to_online_member() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let (mut guest, data) = server.join(code(&joined), "P1").await;
    let guest_id = you(&data).to_string();
    guest
        .send(json!({"type":"transfer_host","member":you(&joined)}))
        .await;
    guest.error("not_host").await;
    host.send(json!({"type":"transfer_host","member":"999"}))
        .await;
    host.error("invalid_message").await;
    host.send(json!({"type":"transfer_host","member":guest_id}))
        .await;
    guest.state(|room| room["host"] == guest_id).await;
}

#[tokio::test(start_paused = true)]
async fn offline_waiting_members_expire_and_transfer_host() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let (mut other, other_joined) = server.join(code(&joined), "Other").await;
    host.disconnect().await;
    other
        .state(|room| member(room, you(&joined))["online"] == false)
        .await;
    tokio::time::advance(Duration::from_secs(60)).await;
    let state = other
        .state(|room| room["members"].as_array().unwrap().len() == 1)
        .await;
    assert_eq!(state["host"], you(&other_joined));
    let mut expired = server.connect().await;
    expired
        .send(json!({"type":"rejoin_room","room_code":code(&joined),"token":joined["token"]}))
        .await;
    expired.error("invalid_token").await;
}

#[tokio::test(start_paused = true)]
async fn playing_keeps_offline_player_seats_but_expires_spectators() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let (mut next_host, next) = server.join(code(&joined), "Next").await;
    let (mut player, player_data) = server.join(code(&joined), "Player").await;
    let (_fourth, _) = server.join(code(&joined), "Fourth").await;
    host.send(json!({"type":"start_game"})).await;
    host.state(|room| room["phase"] == "playing").await;
    let (mut spectator, spectator_data) = server.join(code(&joined), "Spectator").await;
    host.disconnect().await;
    player.disconnect().await;
    spectator.disconnect().await;
    next_host
        .state(|room| {
            room["members"]
                .as_array()
                .unwrap()
                .iter()
                .any(|m| m["id"] == you(&spectator_data) && m["online"] == false)
        })
        .await;
    let mut returning_spectator = server.connect().await;
    returning_spectator
        .send(
            json!({"type":"rejoin_room","room_code":code(&joined),"token":spectator_data["token"]}),
        )
        .await;
    let returned = returning_spectator.until("joined").await;
    assert_eq!(you(&returned), you(&spectator_data));
    assert_eq!(
        member(&returned["room"], you(&returned))["role"],
        "spectator"
    );
    next_host
        .state(|room| member(room, you(&spectator_data))["online"] == true)
        .await;
    returning_spectator.disconnect().await;
    next_host
        .state(|room| member(room, you(&spectator_data))["online"] == false)
        .await;
    tokio::time::advance(Duration::from_secs(60)).await;
    let state = next_host
        .state(|room| room["members"].as_array().unwrap().len() == 4 && room["host"] == you(&next))
        .await;
    assert_eq!(member(&state, you(&joined))["online"], false);
    assert_eq!(member(&state, you(&joined))["role"], "player");
    assert_eq!(member(&state, you(&player_data))["role"], "player");
    let mut restored = server.connect().await;
    restored
        .send(json!({"type":"rejoin_room","room_code":code(&joined),"token":joined["token"]}))
        .await;
    let state = restored.until("joined").await;
    assert_eq!(you(&state), you(&joined));
    assert_eq!(state["room"]["host"], you(&next));
    next_host.send(json!({"type":"end_game"})).await;
    next_host
        .state(|room| room["phase"] == "waiting" && room["members"].as_array().unwrap().len() == 3)
        .await;
}

#[tokio::test(start_paused = true)]
async fn resource_limits_and_empty_room_cleanup_use_virtual_time() {
    let server = TestServer::new(Config {
        max_members: 2,
        max_rooms: 1,
        ..Config::default()
    })
    .await;
    let (mut host, joined) = server.create("Host").await;
    let (mut guest, _) = server.join(code(&joined), "Guest").await;
    let mut extra = server.connect().await;
    extra
        .send(json!({"type":"join_room","room_code":code(&joined),"nickname":"Extra"}))
        .await;
    extra.error("server_busy").await;
    extra
        .send(json!({"type":"create_room","game":"bang","nickname":"Extra"}))
        .await;
    extra.error("server_busy").await;
    host.send(json!({"type":"leave_room"})).await;
    host.until("left").await;
    guest.send(json!({"type":"leave_room"})).await;
    guest.until("left").await;
    tokio::time::advance(Duration::from_secs(599)).await;
    extra
        .send(json!({"type":"create_room","game":"bang","nickname":"Extra"}))
        .await;
    extra.error("server_busy").await;
    tokio::time::advance(Duration::from_secs(1)).await;
    extra
        .send(json!({"type":"join_room","room_code":code(&joined),"nickname":"Extra"}))
        .await;
    extra.error("room_not_found").await;
    extra
        .send(json!({"type":"create_room","game":"bang","nickname":"Extra"}))
        .await;
    extra.until("joined").await;
}

#[tokio::test(start_paused = true)]
async fn websocket_origin_and_size_limits() {
    let server = TestServer::new(Config {
        allowed_origins: vec!["https://trusted.example".into(), "null".into()],
        ..Config::default()
    })
    .await;
    let authority = server
        .url
        .strip_prefix("ws://")
        .unwrap()
        .strip_suffix("/ws")
        .unwrap();
    for origin in [
        format!("http://{authority}"),
        format!("https://{authority}"),
        "https://trusted.example".into(),
    ] {
        let mut request = server.url.as_str().into_client_request().unwrap();
        request
            .headers_mut()
            .insert("origin", origin.parse().unwrap());
        let (mut socket, _) = connect_async(request).await.unwrap();
        socket.close(None).await.unwrap();
    }
    for origin in [
        "https://evil.example".to_owned(),
        "null".into(),
        format!("http://{authority}.evil"),
    ] {
        let mut request = server.url.as_str().into_client_request().unwrap();
        request
            .headers_mut()
            .insert("origin", origin.parse().unwrap());
        match connect_async(request).await {
            Err(tungstenite::Error::Http(response)) => assert_eq!(response.status(), 403),
            _ => panic!("Wrong origin must be rejected"),
        }
    }
    let mut oversized = server.connect().await;
    let _ = oversized
        .0
        .send(Message::Text("x".repeat(16 * 1024 + 1).into()))
        .await;
    assert!(matches!(
        oversized.0.next().await,
        None | Some(Err(_)) | Some(Ok(Message::Close(_)))
    ));

    use tungstenite::protocol::frame::{
        Frame,
        coding::{Data, OpCode},
    };
    let mut fragmented = server.connect().await;
    fragmented
        .0
        .send(Message::Frame(Frame::message(
            vec![b'a'; 9000],
            OpCode::Data(Data::Text),
            false,
        )))
        .await
        .unwrap();
    let _ = fragmented
        .0
        .send(Message::Frame(Frame::message(
            vec![b'a'; 9000],
            OpCode::Data(Data::Continue),
            true,
        )))
        .await;
    assert!(matches!(
        fragmented.0.next().await,
        None | Some(Err(_)) | Some(Ok(Message::Close(_)))
    ));
    let mut healthy = server.connect().await;
    healthy.send(json!({"type":"ping","nonce":1})).await;
    healthy.until("pong").await;
}

#[tokio::test(start_paused = true)]
async fn empty_playing_rooms_expire_even_with_reserved_player_seats() {
    let server = TestServer::new(Config {
        max_rooms: 1,
        ..Config::default()
    })
    .await;
    let (mut host, joined) = server.create("Host").await;
    let mut players = Vec::new();
    for i in 0..3 {
        players.push(server.join(code(&joined), &format!("P{i}")).await);
    }
    host.send(json!({"type":"start_game"})).await;
    host.state(|room| room["phase"] == "playing").await;
    for (client, data) in &mut players {
        client.disconnect().await;
        host.state(|room| member(room, you(data))["online"] == false)
            .await;
    }
    host.send(json!({"type":"leave_room"})).await;
    host.until("left").await;
    tokio::time::advance(Duration::from_secs(599)).await;
    let mut extra = server.connect().await;
    extra
        .send(json!({"type":"create_room","game":"bang","nickname":"Extra"}))
        .await;
    extra.error("server_busy").await;
    tokio::time::advance(Duration::from_secs(1)).await;
    extra
        .send(json!({"type":"rejoin_room","room_code":code(&joined),"token":players[0].1["token"]}))
        .await;
    extra.error("room_not_found").await;
    extra
        .send(json!({"type":"create_room","game":"bang","nickname":"Extra"}))
        .await;
    extra.until("joined").await;
}

#[tokio::test(start_paused = true)]
async fn create_room_delivers_joined_then_initial_snapshot() {
    let server = TestServer::new(Config::default()).await;
    let mut client = server.connect().await;
    client
        .send(json!({"type":"create_room","game":"bang","nickname":"Host"}))
        .await;
    let first = client.0.next().await.unwrap().unwrap();
    assert!(
        matches!(first, Message::Text(_)),
        "Expected joined, received {first:?}"
    );
    let joined: Value = serde_json::from_str(first.to_text().unwrap()).unwrap();
    assert_eq!(joined["type"], "joined");
    let state = client.receive().await;
    assert_eq!(state["type"], "room_state");
    assert_eq!(state["room"], joined["room"]);
    client.send(json!({"type":"ping","nonce":9})).await;
    assert_eq!(client.until("pong").await["nonce"], 9);
}

#[tokio::test(start_paused = true)]
async fn change_game_checks_membership_host_phase_and_availability() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let mut guest = server.connect().await;
    let change = json!({"type":"change_game","game":"uno"});
    guest.send(change.clone()).await;
    guest.error("not_in_room").await;
    guest
        .send(json!({"type":"join_room","room_code":code(&joined),"nickname":"Guest"}))
        .await;
    guest.until("joined").await;
    guest.send(change.clone()).await;
    guest.error("not_host").await;
    host.send(change.clone()).await;
    host.error("game_unavailable").await;

    let (_third, _) = server.join(code(&joined), "Third").await;
    let (_fourth, _) = server.join(code(&joined), "Fourth").await;
    let mut custom = joined["room"]["settings"].clone();
    custom["payload"]["mode"] = json!("club");
    host.send(json!({"type":"update_settings","settings":custom}))
        .await;
    let room = host.state(|room| room["settings"] == custom).await;
    assert_eq!(room["game"], "bang");
    host.send(json!({"type":"change_game","game":"bang"})).await;
    host.send(json!({"type":"ping","nonce":8})).await;
    assert_eq!(host.receive().await["type"], "pong");

    host.send(json!({"type":"start_game"})).await;
    host.until("game_started").await;
    let playing = host.state(|room| room["phase"] == "playing").await;
    assert_eq!(playing["settings"], custom);
    assert_eq!(playing["members"], room["members"]);
    host.send(change).await;
    host.error("wrong_phase").await;
    host.send(json!({"type":"end_game"})).await;
    let waiting = host.state(|room| room["phase"] == "waiting").await;
    assert_eq!(waiting["game"], "bang");
    assert_eq!(waiting["settings"], custom);
}

#[tokio::test(start_paused = true)]
async fn room_settings_are_host_only_validate_roles_and_reset_on_seat_changes() {
    let server = TestServer::new(Config {
        game_seed: Some(42),
        ..Default::default()
    })
    .await;
    let (mut host, joined) = server.create("Host").await;
    let defaults = json!({"game":"bang","payload":{"expansions":[],"mode":"classic","roles":{"deputy":0,"outlaw":2,"renegade":1}}});
    assert_eq!(joined["room"]["settings"], defaults);
    host.send(json!({"type":"update_settings","settings":{"game":"bang","payload":{"mode":"club","roles":{"deputy":1,"outlaw":1,"renegade":1}}}})).await;
    host.error("invalid_settings").await;
    let mut club = defaults.clone();
    club["payload"]["mode"] = json!("club");
    host.send(json!({"type":"update_settings","settings":club}))
        .await;
    host.state(|room| room["settings"] == club).await;
    let mut guests = Vec::new();
    for i in 1..4 {
        let (guest, data) = server.join(code(&joined), &format!("Guest{i}")).await;
        assert_eq!(data["room"]["settings"], club);
        guests.push(guest);
    }
    let custom = json!({"game":"bang","payload":{"expansions":[],"mode":"club","roles":{"deputy":1,"outlaw":1,"renegade":1}}});
    guests[0]
        .send(json!({"type":"update_settings","settings":custom}))
        .await;
    guests[0].error("not_host").await;
    for roles in [
        json!({"deputy":3,"outlaw":0,"renegade":0}),
        json!({"deputy":0,"outlaw":1,"renegade":1}),
        json!({"deputy":255,"outlaw":255,"renegade":255}),
    ] {
        host.send(json!({"type":"update_settings","settings":{"game":"bang","payload":{"mode":"club","roles":roles}}}))
            .await;
        host.error("invalid_settings").await;
        host.send(json!({"type":"ping","nonce":123})).await;
        assert_eq!(host.until("pong").await["nonce"], 123);
    }
    // Dodge City is accepted for a valid role split; the host can switch it off again.
    let mut dodge = custom.clone();
    dodge["payload"]["expansions"] = json!(["dodge_city"]);
    host.send(json!({"type":"update_settings","settings":dodge}))
        .await;
    host.state(|room| room["settings"] == dodge && room["max_players"] == 8)
        .await;
    // Legacy clients omit `expansions`; the room treats that as the plain base game.
    let mut legacy = custom.clone();
    legacy["payload"]
        .as_object_mut()
        .unwrap()
        .remove("expansions");
    host.send(json!({"type":"update_settings","settings":legacy}))
        .await;
    for guest in &mut guests {
        guest.state(|room| room["settings"] == custom).await;
    }
    let (mut fifth, fifth_data) = server.join(code(&joined), "Fifth").await;
    let five = json!({"game":"bang","payload":{"expansions":[],"mode":"club","roles":{"deputy":1,"outlaw":2,"renegade":1}}});
    assert_eq!(fifth_data["room"]["settings"], five);
    fifth.send(json!({"type":"leave_room"})).await;
    fifth.until("left").await;
    host.state(|room| room["settings"] == club).await;
    host.send(json!({"type":"update_settings","settings":custom}))
        .await;
    host.state(|room| room["settings"] == custom).await;
    guests[2].disconnect().await;
    host.state(|room| room["members"][3]["online"] == false)
        .await;
    tokio::time::advance(Duration::from_secs(60)).await;
    host.state(|room| room["members"].as_array().unwrap().len() == 3 && room["settings"] == club)
        .await;
    let (fourth, _) = server.join(code(&joined), "Fourth").await;
    guests[2] = fourth;
    host.send(json!({"type":"update_settings","settings":custom}))
        .await;
    host.state(|room| room["settings"] == custom).await;
    let mut rejoined = server.connect().await;
    rejoined
        .send(json!({"type":"rejoin_room","room_code":code(&joined),"token":joined["token"]}))
        .await;
    assert_eq!(rejoined.until("joined").await["room"]["settings"], custom);
    host = rejoined;
    host.send(json!({"type":"start_game"})).await;
    let mut counts = std::collections::BTreeMap::new();
    for client in std::iter::once(&mut host).chain(guests.iter_mut()) {
        let start = client.until("game_started").await;
        assert_eq!(start["view"]["payload"]["perspective"], "player");
        let own = &start["view"]["payload"]["view"];
        let role = own["table"]["players"][own["you"].as_u64().unwrap() as usize]["role"]
            .as_str()
            .unwrap();
        *counts.entry(role.to_owned()).or_insert(0) += 1;
    }
    assert_eq!(
        counts,
        std::collections::BTreeMap::from([
            ("sheriff".into(), 1),
            ("deputy".into(), 1),
            ("outlaw".into(), 1),
            ("renegade".into(), 1)
        ])
    );
    host.send(json!({"type":"update_settings","settings":custom}))
        .await;
    host.error("wrong_phase").await;
    host.send(json!({"type":"ping","nonce":456})).await;
    assert_eq!(host.until("pong").await["nonce"], 456);
    host.send(json!({"type":"end_game"})).await;
    host.state(|room| room["phase"] == "waiting" && room["settings"] == custom)
        .await;
    host.send(json!({"type":"take_seat"})).await;
    host.state(|room| room["settings"] == club).await;
}

#[tokio::test(start_paused = true)]
async fn disabled_games_and_mismatched_settings_reject_without_fallback() {
    let server = TestServer::new(Config {
        max_rooms: 1,
        ..Default::default()
    })
    .await;
    let mut client = server.connect().await;
    for game in ["uno"] {
        client
            .send(json!({"type":"create_room","game":game,"nickname":"Host"}))
            .await;
        client.error("game_unavailable").await;
        client.send(json!({"type":"ping","nonce":7})).await;
        assert_eq!(client.until("pong").await["nonce"], 7);
    }
    // Disabled games do not allocate rooms or attach the connection to one.
    client
        .send(json!({"type":"create_room","game":"bang","nickname":"Host"}))
        .await;
    let joined = client.until("joined").await;
    let settings = joined["room"]["settings"].clone();
    for game in ["uno"] {
        client
            .send(json!({"type":"update_settings","settings":{"game":game,"payload":{}}}))
            .await;
        client.error("invalid_settings").await;
        let (_, snapshot) = server.join(code(&joined), game).await;
        assert_eq!(snapshot["room"]["settings"], settings);
    }
    client.send(json!({"type":"ping","nonce":8})).await;
    assert_eq!(client.until("pong").await["nonce"], 8);
}

fn bang_presence(payload: Value) -> Value {
    json!({"type":"table_presence","presence":{"game":"bang","payload":payload}})
}

async fn camera_fence(client: &mut support::Client) {
    client.send(json!({"type":"ping","nonce":42})).await;
    loop {
        let value = client.receive().await;
        assert_ne!(value["type"], "table_presence", "Unexpected pose: {value}");
        assert_ne!(value["type"], "error", "Unexpected error: {value}");
        if value["type"] == "pong" {
            return;
        }
    }
}

#[tokio::test(start_paused = true)]
async fn table_presence_is_scoped_validated_rate_limited_and_resets_immediately() {
    let server = TestServer::new(Config::default()).await;
    for enabled in [false, true] {
        let (mut host, joined) = server.create("Host").await;
        let room = code(&joined);
        let (mut observer, _) = server.join(room, "Observer").await;
        let (mut third, _) = server.join(room, "Third").await;
        let (_fourth, _) = server.join(room, "Fourth").await;
        let mut settings = host
            .state(|room| room["members"].as_array().unwrap().len() == 4)
            .await["settings"]
            .clone();
        settings["payload"]["first_person"] = json!(enabled);
        host.send(json!({"type":"update_settings","settings":settings}))
            .await;
        host.state(|room| {
            room["settings"]["payload"]["first_person"]
                .as_bool()
                .unwrap_or(false)
                == enabled
        })
        .await;
        host.send(bang_presence(json!({"yaw":25,"pitch":-20,"dx":0,"dz":0})))
            .await;
        camera_fence(&mut host).await;
        camera_fence(&mut observer).await;

        host.send(json!({"type":"start_game"})).await;
        let started = host.until("game_started").await;
        let player = started["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|seat| seat["member_id"] == you(&joined))
            .unwrap()["player_id"]
            .clone();
        let (mut spectator, watched) = server.join(room, "Spectator").await;
        assert_eq!(member(&watched["room"], you(&watched))["role"], "spectator");
        let (mut outsider, _) = server.create("Outsider").await;

        spectator
            .send(bang_presence(json!({"yaw":30,"pitch":-20,"dx":0,"dz":0})))
            .await;
        camera_fence(&mut spectator).await;
        for (yaw, pitch) in [
            (-105, -20),
            (105, -20),
            (6, -20),
            (0, -90),
            (0, 10),
            (0, -31),
        ] {
            host.send(bang_presence(
                json!({"yaw":yaw,"pitch":pitch,"dx":0,"dz":0}),
            ))
            .await;
        }
        for (dx, dz) in [(-23, -20), (23, -20), (0, 1), (0, -66)] {
            host.send(bang_presence(json!({"yaw":0,"pitch":-20,"dx":dx,"dz":dz})))
                .await;
        }
        for field in ["dx", "dz"] {
            for invalid in [json!(0.5), json!("0"), Value::Null] {
                let mut look = json!({"yaw":0,"pitch":-20,"dx":0,"dz":0});
                look[field] = invalid;
                host.send(bang_presence(look)).await;
                host.error("invalid_message").await;
            }
        }
        camera_fence(&mut host).await;
        camera_fence(&mut observer).await;

        let look = json!({"yaw":40,"pitch":-35,"dx":4,"dz":-27});
        host.send(bang_presence(look.clone())).await;
        host.send(bang_presence(json!({"yaw":60,"pitch":5,"dx":0,"dz":0})))
            .await;
        host.send(bang_presence(Value::Null)).await;
        host.send(bang_presence(Value::Null)).await;
        camera_fence(&mut host).await;
        camera_fence(&mut outsider).await;
        if !enabled {
            camera_fence(&mut observer).await;
            continue;
        }
        for recipient in [&mut observer, &mut third, &mut spectator] {
            let message = recipient.until("table_presence").await;
            assert_eq!(message["player"], player);
            assert_eq!(message["presence"], json!({"game":"bang","payload":look}));
            assert!(message.get("seq").is_none());
            let reset = recipient.until("table_presence").await;
            assert_eq!(reset["player"], player);
            assert_eq!(reset["presence"], json!({"game":"bang","payload":null}));
            camera_fence(recipient).await;
        }

        tokio::time::advance(Duration::from_millis(150)).await;
        let latest = json!({"yaw":-80,"pitch":-85,"dx":-22,"dz":-65});
        host.send(bang_presence(latest.clone())).await;
        assert_eq!(
            observer.until("table_presence").await["presence"]["payload"],
            latest
        );
        let (mut late, joined_late) = server.join(room, "Late").await;
        assert_eq!(joined_late["game"]["seq"], 0);
        camera_fence(&mut late).await;

        let mut replacement = server.connect().await;
        replacement
            .send(json!({"type":"rejoin_room","room_code":room,"token":joined["token"]}))
            .await;
        assert_eq!(replacement.until("joined").await["game"]["seq"], 0);
        assert_eq!(
            observer.until("table_presence").await["presence"]["payload"],
            Value::Null
        );
        let newest = json!({"yaw":-20,"pitch":5,"dx":0,"dz":0});
        replacement.send(bang_presence(newest.clone())).await;
        assert_eq!(
            observer.until("table_presence").await["presence"]["payload"],
            newest
        );
    }

    let mut host = server.connect().await;
    host.send(json!({"type":"create_room","game":"cats","nickname":"Host"}))
        .await;
    let joined = host.until("joined").await;
    let (mut other_game, _) = server.join(code(&joined), "Other").await;
    host.send(json!({"type":"start_game"})).await;
    host.until("game_started").await;
    host.send(bang_presence(json!({"yaw":0,"pitch":-20,"dx":0,"dz":0})))
        .await;
    camera_fence(&mut host).await;
    camera_fence(&mut other_game).await;
}
