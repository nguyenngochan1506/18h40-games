mod support;
use bang::{Action, CardKind, DecisionKind, Event, GameState, PlayerId};
use protocol::{GameView, bang::BangView};
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;
use serde_json::{Value, json};
use server::Config;
use std::time::Duration;
use support::{Client, TestServer};

struct Table {
    server: TestServer,
    clients: Vec<Option<Client>>,
    joined: Vec<Value>,
    spectator: Client,
    state: GameState,
    rng: ChaCha8Rng,
    seq: u32,
    seats: Value,
}

fn snapshot(state: &GameState, player: Option<usize>) -> Value {
    let view = match player.filter(|i| state.players[*i].alive) {
        Some(player) => BangView::Player(bang::view(state, PlayerId(player)).unwrap()),
        None => BangView::Spectator(bang::spectator_view(state)),
    };
    serde_json::to_value(GameView::Bang(view)).unwrap()
}

fn game_snapshot(state: &GameState, player: Option<usize>, seq: u32, seats: &Value) -> Value {
    let mut snapshot = json!({ "seq": seq, "seats": seats, "view": snapshot(state, player) });
    if let Some(clock) = expected_action_clock(state) {
        snapshot["clock_ms"] = clock;
    }
    snapshot
}

fn expected_action_clock(state: &GameState) -> Option<Value> {
    state.config.action_limit_secs.map(|secs| {
        json!(if state.winner.is_some() {
            0
        } else {
            secs * 1000
        })
    })
}

fn check_wire(message: &Value) {
    let text = message.to_string();
    for private in [
        "draw_pile",
        "discard_pile",
        "pending",
        "next_pending_id",
        "hidden_discards",
        "store_pool",
        "slots",
        "visibility",
    ] {
        assert!(
            !text.contains(&format!("\"{private}\":")),
            "Raw state/event leaked: {private}"
        );
    }
}

impl Table {
    async fn new(count: usize, seed: u64) -> Self {
        Self::with_action_limit(count, seed, None).await
    }

    async fn with_action_limit(count: usize, seed: u64, action_limit_secs: Option<u32>) -> Self {
        let server = TestServer::new(Config {
            game_seed: Some(seed),
            ..Config::default()
        })
        .await;
        let (host, first) = server.create("Host").await;
        assert!(first["game"].is_null());
        let mut clients = vec![Some(host)];
        let mut joined = vec![first];
        for i in 1..count {
            let (client, data) = server
                .join(joined[0]["room_code"].as_str().unwrap(), &format!("P{i}"))
                .await;
            clients.push(Some(client));
            joined.push(data);
        }
        let seats = json!(joined.iter().enumerate().map(|(i, data)| json!({"player_id":i,"member_id":data["room"]["you"],"nickname":if i == 0 {"Host".to_owned()} else {format!("P{i}")}})).collect::<Vec<_>>());
        let early_spectator = if count == 7 {
            Some(
                server
                    .join(joined[0]["room_code"].as_str().unwrap(), "Watcher")
                    .await
                    .0,
            )
        } else {
            None
        };
        let config = bang::GameConfig {
            roles: bang::RoleCounts::standard(count),
            action_limit_secs,
            ..Default::default()
        };
        let host = clients[0].as_mut().unwrap();
        if let Some(secs) = action_limit_secs {
            host.send(
                json!({"type":"update_settings","settings":{"game":"bang","payload":config}}),
            )
            .await;
            host.state(|room| room["settings"]["payload"]["action_limit_secs"] == secs)
                .await;
        }
        host.send(json!({"type":"start_game"})).await;
        let mut rng = ChaCha8Rng::seed_from_u64(seed);
        let (state, events) = bang::setup(count, config, &mut rng).unwrap();
        for (i, client) in clients.iter_mut().enumerate() {
            let message = client.as_mut().unwrap().until("game_started").await;
            check_wire(&message);
            assert_eq!(message["seq"], 0);
            assert_eq!(message["seats"], seats);
            assert_eq!(message["view"], snapshot(&state, Some(i)));
        }
        let mut spectator = if let Some(mut client) = early_spectator {
            let message = client.until("game_started").await;
            assert_eq!(message["seq"], 0);
            assert_eq!(message["seats"], seats);
            assert_eq!(message["view"], snapshot(&state, None));
            client
        } else {
            // Join after initial broadcasts have been checked below.
            server.connect().await
        };
        for (i, client) in clients.iter_mut().enumerate() {
            assert_update(client.as_mut().unwrap(), &state, &events, Some(i), 0).await;
            client
                .as_mut()
                .unwrap()
                .state(|room| room["phase"] == "playing")
                .await;
        }
        if count == 7 {
            assert_update(&mut spectator, &state, &events, None, 0).await;
            spectator.state(|room| room["phase"] == "playing").await;
        } else {
            spectator.send(json!({"type":"join_room","room_code":joined[0]["room_code"],"nickname":"Watcher"})).await;
            let data = spectator.until("joined").await;
            assert_eq!(data["game"], game_snapshot(&state, None, 0, &seats));
            spectator.state(|room| room["phase"] == "playing").await;
        }
        Self {
            server,
            clients,
            joined,
            spectator,
            state,
            rng,
            seq: 0,
            seats,
        }
    }

    async fn updates(&mut self, events: &[Event]) {
        self.seq += 1;
        for (i, client) in self.clients.iter_mut().enumerate() {
            if let Some(client) = client {
                assert_update(client, &self.state, events, Some(i), self.seq).await;
            }
        }
        assert_update(&mut self.spectator, &self.state, events, None, self.seq).await;
    }

    async fn act(&mut self, player: PlayerId, action: Action) {
        self.clients[player.0]
            .as_mut()
            .unwrap()
            .send(json!({"type":"game_action","action":{"game":"bang","payload":action}}))
            .await;
        let events = bang::apply(&mut self.state, player, action, &mut self.rng).unwrap();
        self.updates(&events).await;
    }

    async fn skip(&mut self, host: usize) {
        self.clients[host]
            .as_mut()
            .unwrap()
            .send(json!({"type":"host_skip"}))
            .await;
        let (player, action) = bang::default_action(&self.state).unwrap();
        let events = bang::apply(&mut self.state, player, action, &mut self.rng).unwrap();
        self.updates(&events).await;
    }

    async fn disconnect(&mut self, player: usize) {
        self.clients[player].as_mut().unwrap().disconnect().await;
        self.clients[player] = None;
        let member = self.joined[player]["room"]["you"].clone();
        self.spectator
            .state(|room| {
                room["members"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|m| m["id"] == member && m["online"] == false)
            })
            .await;
    }

    async fn rejoin(&mut self, player: usize) {
        let mut client = self.server.connect().await;
        client.send(json!({"type":"rejoin_room","room_code":self.joined[0]["room_code"],"token":self.joined[player]["token"]})).await;
        let joined = client.until("joined").await;
        assert_eq!(
            joined["game"],
            game_snapshot(&self.state, Some(player), self.seq, &self.seats)
        );
        client.state(|room| room["phase"] == "playing").await;
        self.clients[player] = Some(client);
    }
}

async fn assert_update(
    client: &mut Client,
    state: &GameState,
    events: &[Event],
    player: Option<usize>,
    seq: u32,
) {
    let kind = if state.winner.is_some() {
        "game_over"
    } else {
        "game_update"
    };
    let message = client.until(kind).await;
    check_wire(&message);
    assert_eq!(
        message.get("clock_ms"),
        expected_action_clock(state).as_ref(),
        "Action clock on {kind} at seq {seq}"
    );
    assert_eq!(message["seq"], seq);
    assert_eq!(message["update"]["game"], "bang");
    assert_eq!(
        message["update"]["view"],
        snapshot(state, player)["payload"]
    );
    let recipient = player.filter(|i| state.players[*i].alive).map(PlayerId);
    let expected: Vec<_> = bang::filter_events(events, recipient)
        .into_iter()
        .map(|event| event.kind)
        .collect();
    assert_eq!(
        message["update"]["events"],
        serde_json::to_value(expected).unwrap()
    );
}

// Rejecting a command must not silently produce an update before the error.
async fn rejected(client: &mut Client, code: &str) {
    loop {
        let message = client.receive().await;
        if message["type"] == "error" {
            assert_eq!(message["code"], code);
            break;
        }
        assert_eq!(message["type"], "room_state");
    }
}

fn bot_action(state: &GameState, rng: &ChaCha8Rng) -> (PlayerId, Action) {
    let default = bang::default_action(state).unwrap();
    if !state.pending.is_empty() {
        return default;
    }
    let player = default.0;
    for kind in [
        CardKind::Bang,
        CardKind::Duel,
        CardKind::Gatling,
        CardKind::Indians,
        CardKind::Stagecoach,
        CardKind::WellsFargo,
    ] {
        for &card in &state.players[player.0].hand {
            if card.card().unwrap().kind != kind {
                continue;
            }
            for target in (0..state.players.len())
                .map(|i| Some(PlayerId(i)))
                .chain([None])
            {
                let action = Action::Play { card, target };
                if bang::apply(&mut state.clone(), player, action.clone(), &mut rng.clone()).is_ok()
                {
                    return (player, action);
                }
            }
        }
    }
    default
}

#[tokio::test(start_paused = true)]
async fn games_for_four_through_seven_match_engine_views_and_private_events() {
    for count in 4..=7 {
        let mut table = Table::new(count, 42).await;
        let (owner, action) = bang::default_action(&table.state).unwrap();
        let wrong = (owner.0 + 1) % count;
        table.clients[wrong]
            .as_mut()
            .unwrap()
            .send(json!({"type":"game_action","player":owner.0,"action":{"game":"bang","payload":action}}))
            .await;
        rejected(table.clients[wrong].as_mut().unwrap(), "illegal_action").await;
        table
            .spectator
            .send(json!({"type":"game_action","player":owner.0,"action":{"game":"bang","payload":action}}))
            .await;
        rejected(&mut table.spectator, "illegal_action").await;
        table.spectator.send(json!({"type":"host_skip"})).await;
        rejected(&mut table.spectator, "not_host").await;
        for action in [
            Action::Play {
                card: bang::CardId(255),
                target: Some(PlayerId(usize::MAX)),
            },
            Action::Respond {
                pending_id: bang::PendingId(u64::MAX),
                card: Some(bang::CardId(255)),
            },
            Action::SidHeal {
                pending_id: None,
                discard: [bang::CardId(255); 2],
            },
        ] {
            table.clients[owner.0]
                .as_mut()
                .unwrap()
                .send(json!({"type":"game_action","action":{"game":"bang","payload":action}}))
                .await;
            rejected(table.clients[owner.0].as_mut().unwrap(), "illegal_action").await;
        }
        assert_eq!(table.seq, 0);
        table.rejoin(owner.0).await;
        table.skip(0).await; // Exact seq/view/event checks prove errors left sequence, RNG and state unchanged.
        let mut reacted = false;
        for _ in 0..100 {
            let (player, action) = bot_action(&table.state, &table.rng);
            table.act(player, action).await;
            if matches!(
                table.state.decision().map(|d| d.kind),
                Some(DecisionKind::AttackResponse { .. } | DecisionKind::Duel)
            ) {
                reacted = true;
                break;
            }
        }
        assert!(reacted);
        let late = table
            .server
            .join(table.joined[0]["room_code"].as_str().unwrap(), "Late")
            .await
            .1;
        assert_eq!(
            late["game"],
            game_snapshot(&table.state, None, table.seq, &table.seats)
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_complete_seeded_game_crosses_websocket_then_waits_for_host_end() {
    complete_seeded_game(None).await;
}

#[tokio::test(start_paused = true)]
async fn a_finished_timed_bang_game_reports_zero_on_game_over_and_rejoin() {
    complete_seeded_game(Some(30)).await;
}

async fn complete_seeded_game(action_limit_secs: Option<u32>) {
    let mut table = Table::with_action_limit(4, 42, action_limit_secs).await;
    let mut steps = 0;
    while table.state.winner.is_none() && steps < 4096 {
        let (player, action) = bot_action(&table.state, &table.rng);
        table.act(player, action).await;
        steps += 1;
    }
    assert!(table.state.winner.is_some(), "Network bot game must finish");
    assert_eq!(table.seq, steps);
    let (mut late, joined) = table
        .server
        .join(table.joined[0]["room_code"].as_str().unwrap(), "After")
        .await;
    assert_eq!(joined["room"]["phase"], "playing");
    assert_eq!(
        joined["game"],
        game_snapshot(&table.state, None, table.seq, &table.seats)
    );
    table.rejoin(0).await;
    table.clients[0]
        .as_mut()
        .unwrap()
        .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::EndTurn{discard:vec![]}}}))
        .await;
    rejected(table.clients[0].as_mut().unwrap(), "wrong_phase").await;
    table.clients[0]
        .as_mut()
        .unwrap()
        .send(json!({"type":"host_skip"}))
        .await;
    rejected(table.clients[0].as_mut().unwrap(), "wrong_phase").await;
    table.clients[0]
        .as_mut()
        .unwrap()
        .send(json!({"type":"end_game"}))
        .await;
    for client in table.clients.iter_mut().flatten() {
        client.state(|room| room["phase"] == "waiting").await;
    }
    late.state(|room| room["phase"] == "waiting").await;
    let (_, snapshot) = table
        .server
        .join(table.joined[0]["room_code"].as_str().unwrap(), "Reset")
        .await;
    assert!(snapshot["game"].is_null());
    println!(
        "Network game: seed=42, players=4, actions={steps}, winner={:?}",
        table.state.winner
    );
}

#[tokio::test(start_paused = true)]
async fn offline_top_decisions_get_their_own_full_window_and_rejoin_cancels_deadline() {
    let seed = (0..100)
        .find(|seed| {
            let (state, _) = bang::setup(
                4,
                bang::GameConfig {
                    roles: bang::RoleCounts::standard(4),
                    ..Default::default()
                },
                &mut ChaCha8Rng::seed_from_u64(*seed),
            )
            .unwrap();
            matches!(state.decision().unwrap().kind, DecisionKind::DrawChoice)
                && state.decision().unwrap().player != PlayerId(0)
        })
        .unwrap();
    let mut table = Table::new(4, seed).await;
    let offline = table.state.decision().unwrap().player.0;
    table.disconnect(offline).await;
    tokio::time::advance(Duration::from_secs(59)).await;
    table
        .spectator
        .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::EndTurn{discard:vec![]}}}))
        .await;
    rejected(&mut table.spectator, "illegal_action").await;
    tokio::time::advance(Duration::from_secs(1)).await;
    let (player, action) = bang::default_action(&table.state).unwrap();
    let events = bang::apply(&mut table.state, player, action, &mut table.rng).unwrap();
    table.updates(&events).await;
    assert_eq!(table.state.decision().unwrap().player.0, offline);
    assert_eq!(table.state.decision().unwrap().kind, DecisionKind::Turn);
    tokio::time::advance(Duration::from_secs(59)).await;
    table
        .spectator
        .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::EndTurn{discard:vec![]}}}))
        .await;
    rejected(&mut table.spectator, "illegal_action").await;
    table.rejoin(offline).await;
    tokio::time::advance(Duration::from_secs(61)).await;
    table
        .spectator
        .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::EndTurn{discard:vec![]}}}))
        .await;
    rejected(&mut table.spectator, "illegal_action").await;
    table.skip(0).await;
}

#[tokio::test(start_paused = true)]
async fn host_skip_and_offline_timeout_flip_barrel_before_a_fresh_damage_window() {
    let seed = (0..10_000)
        .find(|seed| {
            let mut rng = ChaCha8Rng::seed_from_u64(*seed);
            let (mut state, _) = bang::setup(4, bang::GameConfig::default(), &mut rng).unwrap();
            if state.decision().unwrap().kind != DecisionKind::Turn {
                return false;
            }
            let defender = state.turn.player;
            let Some(&barrel) = state.players[defender.0]
                .hand
                .iter()
                .find(|id| id.card().unwrap().kind == CardKind::Barrel)
            else {
                return false;
            };
            bang::apply(
                &mut state,
                defender,
                Action::Play {
                    card: barrel,
                    target: None,
                },
                &mut rng,
            )
            .unwrap();
            for _ in 0..4 {
                let (player, action) = bang::default_action(&state).unwrap();
                bang::apply(&mut state, player, action, &mut rng).unwrap();
                if state.pending.is_empty() {
                    break;
                }
            }
            let shooter = state.turn.player;
            if shooter == defender || !state.pending.is_empty() {
                return false;
            }
            let Some(&bang) = state.players[shooter.0]
                .hand
                .iter()
                .find(|id| id.card().unwrap().kind == CardKind::Bang)
            else {
                return false;
            };
            bang::apply(
                &mut state,
                shooter,
                Action::Play {
                    card: bang,
                    target: Some(defender),
                },
                &mut rng,
            )
            .is_ok()
                && matches!(
                    state.decision().unwrap().kind,
                    DecisionKind::AttackResponse {
                        remaining: 1,
                        checks_left: 1,
                        ..
                    }
                )
                && state.players[defender.0].character != bang::Character::LuckyDuke
                && state.draw_pile.last().unwrap().card().unwrap().suit != bang::Suit::Hearts
        })
        .expect("A seeded real deal with Barrel and a failed draw");
    for offline in [false, true] {
        let mut table = Table::new(4, seed).await;
        let defender = table.state.turn.player;
        let barrel = *table.state.players[defender.0]
            .hand
            .iter()
            .find(|id| id.card().unwrap().kind == CardKind::Barrel)
            .unwrap();
        table
            .act(
                defender,
                Action::Play {
                    card: barrel,
                    target: None,
                },
            )
            .await;
        for _ in 0..4 {
            table.skip(0).await;
            if table.state.pending.is_empty() {
                break;
            }
        }
        let shooter = table.state.turn.player;
        let bang = *table.state.players[shooter.0]
            .hand
            .iter()
            .find(|id| id.card().unwrap().kind == CardKind::Bang)
            .unwrap();
        table
            .act(
                shooter,
                Action::Play {
                    card: bang,
                    target: Some(defender),
                },
            )
            .await;
        let health = table.state.players[defender.0].health;
        let mut previous_id = table.state.decision().unwrap().pending_id.unwrap();
        if offline {
            table.disconnect(defender.0).await;
        }
        for flip in [true, false] {
            let (player, action) = bang::default_action(&table.state).unwrap();
            assert_eq!(player, defender);
            assert_eq!(
                action,
                if flip {
                    Action::FlipBarrel {
                        pending_id: previous_id,
                    }
                } else {
                    Action::Respond {
                        pending_id: previous_id,
                        card: None,
                    }
                }
            );
            if offline {
                tokio::time::advance(Duration::from_secs(59)).await;
                table
                    .spectator
                    .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::EndTurn{discard:vec![]}}}))
                    .await;
                rejected(&mut table.spectator, "illegal_action").await;
                tokio::time::advance(Duration::from_secs(1)).await;
                let events = bang::apply(&mut table.state, player, action, &mut table.rng).unwrap();
                table.updates(&events).await;
            } else {
                table.skip(0).await;
            }
            assert_eq!(
                table.state.players[defender.0].health,
                health - i16::from(!flip)
            );
            if flip {
                let decision = table.state.decision().unwrap();
                assert!(matches!(
                    decision.kind,
                    DecisionKind::AttackResponse { checks_left: 0, .. }
                ));
                let next_id = decision.pending_id.unwrap();
                assert_ne!(next_id, previous_id);
                previous_id = next_id;
            }
        }
        assert!(table.state.pending.is_empty());
        assert_eq!(table.state.decision().unwrap().kind, DecisionKind::Turn);
    }
}

#[tokio::test(start_paused = true)]
async fn leaving_a_game_defaults_the_reserved_seat_immediately_and_invalidates_its_token() {
    let mut table = Table::new(4, 42).await;
    let leaving = table.state.decision().unwrap().player.0;
    table.clients[leaving]
        .as_mut()
        .unwrap()
        .send(json!({"type":"leave_room"}))
        .await;
    table.clients[leaving].as_mut().unwrap().until("left").await;
    let mut departed = table.clients[leaving].take().unwrap();
    let mut defaults = 0;
    while table
        .state
        .decision()
        .is_some_and(|d| d.player.0 == leaving)
    {
        let (player, action) = bang::default_action(&table.state).unwrap();
        let events = bang::apply(&mut table.state, player, action, &mut table.rng).unwrap();
        table.updates(&events).await;
        defaults += 1;
    }
    assert!(defaults > 0);
    departed.send(json!({"type":"rejoin_room","room_code":table.joined[0]["room_code"],"token":table.joined[leaving]["token"]})).await;
    departed.error("invalid_token").await;
    assert_eq!(table.state.players.len(), 4);
    let (_, late) = table
        .server
        .join(table.joined[0]["room_code"].as_str().unwrap(), "AfterLeave")
        .await;
    assert_eq!(
        late["game"],
        game_snapshot(&table.state, None, table.seq, &table.seats)
    );
    assert!(
        !late["room"]["members"]
            .as_array()
            .unwrap()
            .iter()
            .any(|member| member["id"] == table.seats[leaving]["member_id"])
    );
    assert_eq!(late["game"]["seats"][leaving], table.seats[leaving]);
    // Future turns of the departed seat must also be skipped without advancing virtual time.
    let mut seen_again = false;
    for _ in 0..24 {
        let (player, action) = bang::default_action(&table.state).unwrap();
        table.clients[player.0]
            .as_mut()
            .unwrap()
            .send(json!({"type":"game_action","action":{"game":"bang","payload":action}}))
            .await;
        let events = bang::apply(&mut table.state, player, action, &mut table.rng).unwrap();
        table.updates(&events).await;
        while table
            .state
            .decision()
            .is_some_and(|d| d.player.0 == leaving)
        {
            let (player, action) = bang::default_action(&table.state).unwrap();
            let events = bang::apply(&mut table.state, player, action, &mut table.rng).unwrap();
            table.updates(&events).await;
            seen_again = true;
        }
        if seen_again {
            break;
        }
    }
    assert!(seen_again);
}

#[tokio::test]
async fn ping_barrier_follows_the_same_connections_action_update_or_error() {
    tokio::time::timeout(Duration::from_secs(5), async {
        let mut table = Table::new(4, 42).await;
        let host = table.clients[0].as_mut().unwrap();
        host.send(json!({"type":"host_skip"})).await;
        host.send(json!({"type":"ping","nonce":41})).await;
        let mut saw_update = false;
        loop {
            let message = host.receive().await;
            match message["type"].as_str().unwrap() {
                "game_update" => {
                    assert_eq!(message["seq"], 1);
                    saw_update = true;
                }
                "pong" => {
                    assert_eq!(message["nonce"], 41);
                    assert!(saw_update, "The pong must follow the action's update");
                    break;
                }
                "room_state" => {}
                other => panic!("Unexpected message: {other}"),
            }
        }
        host.send(json!({"type":"game_action","action":{"game":"bang","payload":{"type":"respond","pending_id":4294967295_u32,"card":null}}})).await;
        host.send(json!({"type":"ping","nonce":42})).await;
        let error = host.receive().await;
        assert_eq!(error["type"], "error");
        assert_eq!(error["code"], "illegal_action");
        let barrier = host.receive().await;
        assert_eq!(barrier["type"], "pong");
        assert_eq!(barrier["nonce"], 42);
    })
    .await
    .expect("The action/pong barrier timed out");
}

#[tokio::test]
async fn blind_store_stays_private_for_all_connections_and_rejoin_snapshots() {
    let seed = (0..10000)
        .find(|seed| {
            let (state, _) = bang::setup(
                4,
                bang::GameConfig {
                    roles: bang::RoleCounts::standard(4),
                    ..Default::default()
                },
                &mut ChaCha8Rng::seed_from_u64(*seed),
            )
            .unwrap();
            let player = state.turn.player;
            state
                .decision()
                .is_some_and(|d| d.kind == DecisionKind::Turn)
                && state.players[player.0]
                    .hand
                    .iter()
                    .any(|id| id.card().unwrap().kind == CardKind::GeneralStore)
        })
        .unwrap();
    let mut table = Table::new(4, seed).await;
    let owner = table.state.turn.player;
    let card = *table.state.players[owner.0]
        .hand
        .iter()
        .find(|id| id.card().unwrap().kind == CardKind::GeneralStore)
        .unwrap();
    table.act(owner, Action::Play { card, target: None }).await;
    assert_eq!(bang::spectator_view(&table.state).store_slots, 4);
    let pool = match &table.state.pending.last().unwrap().kind {
        bang::PendingKind::GeneralStore { pool, .. } => pool.clone(),
        _ => unreachable!(),
    };
    for player in 0..4 {
        let own = bang::view(&table.state, PlayerId(player)).unwrap();
        assert!(own.choices.is_empty());
        assert!(!own.hand.iter().any(|id| pool.contains(id)));
        table.rejoin(player).await;
    }
    let (_late_watcher, watcher_joined) = table
        .server
        .join(
            table.joined[0]["room_code"].as_str().unwrap(),
            "LateWatcher",
        )
        .await;
    check_wire(&watcher_joined);
    assert_eq!(
        watcher_joined["game"],
        game_snapshot(&table.state, None, table.seq, &table.seats)
    );
    let mut watcher_rejoined = table.server.connect().await;
    watcher_rejoined.send(json!({"type":"rejoin_room","room_code":table.joined[0]["room_code"],"token":watcher_joined["token"]})).await;
    let snapshot = watcher_rejoined.until("joined").await;
    check_wire(&snapshot);
    assert_eq!(
        snapshot["game"],
        game_snapshot(&table.state, None, table.seq, &table.seats)
    );
    for remaining in (1..=4).rev() {
        let decision = table.state.decision().unwrap();
        assert_eq!(bang::spectator_view(&table.state).store_slots, remaining);
        let slot = remaining - 1;
        let selected = match &table.state.pending.last().unwrap().kind {
            bang::PendingKind::GeneralStore { pool, .. } => pool[usize::from(slot)],
            _ => unreachable!(),
        };
        // Table::act checks every real client's filtered events and view against the engine,
        // including the spectator, so a public receipt or raw store IDs fail the wire check.
        table
            .act(
                decision.player,
                Action::ChooseStoreSlot {
                    pending_id: decision.pending_id.unwrap(),
                    slot,
                },
            )
            .await;
        assert!(
            table.state.players[decision.player.0]
                .hand
                .contains(&selected)
        );
    }
    assert_eq!(bang::spectator_view(&table.state).store_slots, 0);
}

#[tokio::test(start_paused = true)]
async fn manual_checks_are_routed_to_the_authenticated_owner_and_defaults_do_not_stall() {
    let seed = (0..200_000)
        .find(|seed| {
            let (state, _) = bang::setup(
                4,
                bang::GameConfig::default(),
                &mut ChaCha8Rng::seed_from_u64(*seed),
            )
            .unwrap();
            let has = |player: usize, kind| {
                state.players[player]
                    .hand
                    .iter()
                    .any(|card| card.card().unwrap().kind == kind)
            };
            state.turn.player == PlayerId(0)
                && matches!(state.decision().unwrap().kind, DecisionKind::Turn)
                && has(0, CardKind::Dynamite)
                && has(0, CardKind::Bang)
                && has(1, CardKind::Barrel)
                && state.players[1].character != bang::Character::LuckyDuke
                && state.players[1].character != bang::Character::PaulRegret
        })
        .unwrap();
    let mut table = Table::new(4, seed).await;
    let held = |state: &GameState, player: usize, kind| {
        *state.players[player]
            .hand
            .iter()
            .find(|card| card.card().unwrap().kind == kind)
            .unwrap()
    };
    let dynamite = held(&table.state, 0, CardKind::Dynamite);
    let bang = held(&table.state, 0, CardKind::Bang);
    table
        .act(
            PlayerId(0),
            Action::Play {
                card: dynamite,
                target: None,
            },
        )
        .await;
    let own = &table.state.players[0];
    let excess = own.hand.len().saturating_sub(own.health as usize);
    let discard = own
        .hand
        .iter()
        .copied()
        .filter(|card| *card != bang)
        .take(excess)
        .collect();
    table.act(PlayerId(0), Action::EndTurn { discard }).await;
    for _ in 0..12 {
        if table.state.turn.player == PlayerId(1)
            && matches!(table.state.decision().unwrap().kind, DecisionKind::Turn)
        {
            break;
        }
        let (player, action) = bang::default_action(&table.state).unwrap();
        table.act(player, action).await;
    }
    let barrel = held(&table.state, 1, CardKind::Barrel);
    table
        .act(
            PlayerId(1),
            Action::Play {
                card: barrel,
                target: None,
            },
        )
        .await;
    for _ in 0..24 {
        if matches!(
            table.state.decision().unwrap().kind,
            DecisionKind::Check {
                reason: CardKind::Dynamite
            }
        ) {
            break;
        }
        let (player, action) = bang::default_action(&table.state).unwrap();
        table.act(player, action).await;
    }
    let decision = table.state.decision().unwrap();
    assert_eq!(decision.player, PlayerId(0));
    assert_eq!(
        decision.kind,
        DecisionKind::Check {
            reason: CardKind::Dynamite
        }
    );
    let pending_id = decision.pending_id.unwrap();
    for actor in [1, 0] {
        let id = if actor == 0 {
            bang::PendingId(pending_id.0 + 1)
        } else {
            pending_id
        };
        table.clients[actor]
            .as_mut()
            .unwrap()
            .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::FlipCheck { pending_id:id }}}))
            .await;
        rejected(table.clients[actor].as_mut().unwrap(), "illegal_action").await;
    }
    table
        .spectator
        .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::FlipCheck { pending_id }}}))
        .await;
    rejected(&mut table.spectator, "illegal_action").await;
    table.rejoin(0).await;
    assert_eq!(table.state.decision().unwrap(), decision);
    table
        .act(PlayerId(0), Action::FlipCheck { pending_id })
        .await;
    while !matches!(table.state.decision().unwrap().kind, DecisionKind::Turn) {
        let (player, action) = bang::default_action(&table.state).unwrap();
        table.act(player, action).await;
    }
    table
        .act(
            PlayerId(0),
            Action::Play {
                card: bang,
                target: Some(PlayerId(1)),
            },
        )
        .await;
    let decision = table.state.decision().unwrap();
    assert!(
        matches!(decision.kind, DecisionKind::AttackResponse { checks_left, .. } if checks_left > 0)
    );
    let pending_id = decision.pending_id.unwrap();
    table.clients[0]
        .as_mut()
        .unwrap()
        .send(json!({"type":"game_action","action":{"game":"bang","payload":Action::FlipBarrel { pending_id }}}))
        .await;
    rejected(table.clients[0].as_mut().unwrap(), "illegal_action").await;
    table
        .act(PlayerId(1), Action::FlipBarrel { pending_id })
        .await;
    if matches!(
        table.state.decision().unwrap().kind,
        DecisionKind::AttackResponse { .. }
    ) {
        assert!(matches!(
            bang::default_action(&table.state).unwrap().1,
            Action::Respond { card: None, .. }
        ));
        table.skip(0).await;
    }
    while !matches!(table.state.decision().unwrap().kind, DecisionKind::Turn) {
        table.skip(0).await;
    }
}

#[tokio::test(start_paused = true)]
async fn blind_hand_slots_authorize_actor_keep_maps_private_and_resume_or_timeout() {
    for (kind, timeout) in [
        (CardKind::Panic, false),
        (CardKind::CatBalou, false),
        (CardKind::Panic, true),
    ] {
        let seed = (0..10_000)
            .find(|seed| {
                let (state, _) = bang::setup(
                    4,
                    bang::GameConfig {
                        roles: bang::RoleCounts::standard(4),
                        ..Default::default()
                    },
                    &mut ChaCha8Rng::seed_from_u64(*seed),
                )
                .unwrap();
                state.turn.player == PlayerId(0)
                    && matches!(state.decision().unwrap().kind, DecisionKind::Turn)
                    && state.players[0]
                        .hand
                        .iter()
                        .any(|card| card.card().unwrap().kind == kind)
                    && (kind != CardKind::Panic
                        || bang::effective_distance(&state, PlayerId(0), PlayerId(1)).unwrap() <= 1)
            })
            .unwrap();
        let mut table = Table::new(4, seed).await;
        let card = *table.state.players[0]
            .hand
            .iter()
            .find(|card| card.card().unwrap().kind == kind)
            .unwrap();
        let before = table.state.players[1].hand.clone();
        table
            .act(
                PlayerId(0),
                Action::AffectCard {
                    card,
                    target: PlayerId(1),
                    selection: bang::CardSelection::Hand,
                },
            )
            .await;
        assert_eq!(table.state.players[1].hand, before);
        let pending_id = table.state.decision().unwrap().pending_id.unwrap();
        let count = before.len() as u8;
        for (client, action) in [
            (
                1,
                Action::ChooseHandSlot {
                    pending_id,
                    slot: 0,
                },
            ),
            (
                0,
                Action::ChooseHandSlot {
                    pending_id,
                    slot: count,
                },
            ),
            (
                0,
                Action::ChooseHandSlot {
                    pending_id: bang::PendingId(pending_id.0 + 1),
                    slot: 0,
                },
            ),
        ] {
            table.clients[client]
                .as_mut()
                .unwrap()
                .send(json!({"type":"game_action","action":{"game":"bang","payload":action}}))
                .await;
            rejected(table.clients[client].as_mut().unwrap(), "illegal_action").await;
        }
        table.spectator.send(json!({"type":"game_action","action":{"game":"bang","payload":Action::ChooseHandSlot { pending_id, slot: 0 }}})).await;
        rejected(&mut table.spectator, "illegal_action").await;
        table.disconnect(1).await;
        table.rejoin(1).await;
        table.disconnect(0).await;
        table.rejoin(0).await;
        if timeout {
            table.disconnect(0).await;
            tokio::time::advance(Duration::from_secs(59)).await;
            table.spectator.send(json!({"type":"game_action","action":{"game":"bang","payload":Action::ChooseHandSlot { pending_id, slot: 0 }}})).await;
            rejected(&mut table.spectator, "illegal_action").await;
            assert_eq!(table.state.players[1].hand, before);
            tokio::time::advance(Duration::from_secs(1)).await;
            let (player, action) = bang::default_action(&table.state).unwrap();
            assert_eq!(
                action,
                Action::ChooseHandSlot {
                    pending_id,
                    slot: 0
                }
            );
            let events = bang::apply(&mut table.state, player, action, &mut table.rng).unwrap();
            table.updates(&events).await;
            table.rejoin(0).await;
        } else {
            let action = Action::ChooseHandSlot {
                pending_id,
                slot: count - 1,
            };
            table.act(PlayerId(0), action.clone()).await;
            table.clients[0]
                .as_mut()
                .unwrap()
                .send(json!({"type":"game_action","action":{"game":"bang","payload":action}}))
                .await;
            rejected(table.clients[0].as_mut().unwrap(), "illegal_action").await;
        }
        assert_eq!(table.state.players[1].hand.len(), before.len() - 1);
        assert!(!matches!(
            table.state.decision().unwrap().kind,
            DecisionKind::PickHandSlot { .. }
        ));
    }
}

#[tokio::test]
async fn bang_first_person_is_broadcast_and_can_only_be_set_by_the_waiting_host() {
    let server = TestServer::new(Config::default()).await;
    let (mut host, joined) = server.create("Host").await;
    let code = joined["room_code"].as_str().unwrap();
    assert!(joined["room"]["settings"]["payload"]["first_person"].is_null());
    let (mut guest, _) = server.join(code, "Guest").await;
    let mut config = bang::GameConfig {
        first_person: true,
        ..Default::default()
    };
    let update = json!({"type":"update_settings","settings":{"game":"bang","payload":config}});
    guest.send(update.clone()).await;
    guest.error("not_host").await;
    host.send(update).await;
    for client in [&mut host, &mut guest] {
        client
            .state(|room| room["settings"]["payload"]["first_person"] == true)
            .await;
    }
    let (_third, third) = server.join(code, "P3").await;
    let (_fourth, fourth) = server.join(code, "P4").await;
    assert_eq!(third["room"]["settings"]["payload"]["first_person"], true);
    assert_eq!(fourth["room"]["settings"]["payload"]["first_person"], true);
    host.send(json!({"type":"start_game"})).await;
    host.until("game_started").await;
    config.first_person = false;
    host.send(json!({"type":"update_settings","settings":{"game":"bang","payload":config}}))
        .await;
    host.error("wrong_phase").await;
    let (_, spectator) = server.join(code, "Watcher").await;
    assert_eq!(
        spectator["room"]["settings"]["payload"]["first_person"],
        true
    );
}

#[tokio::test(start_paused = true)]
async fn bang_reports_the_remaining_action_clock_on_start_update_and_rejoin() {
    let server = TestServer::new(Config {
        game_seed: Some(7),
        ..Config::default()
    })
    .await;
    let (mut host, joined) = server.create("Host").await;
    let room_code = joined["room_code"].as_str().unwrap();
    let mut guests = Vec::new();
    for i in 1..4 {
        guests.push(server.join(room_code, &format!("P{i}")).await.0);
    }
    let settings = bang::GameConfig {
        action_limit_secs: Some(30),
        ..Default::default()
    };
    host.send(json!({"type":"update_settings","settings":{"game":"bang","payload":settings}}))
        .await;
    host.state(|room| room["settings"]["payload"]["action_limit_secs"] == 30)
        .await;
    host.send(json!({"type":"start_game"})).await;
    assert_eq!(host.until("game_started").await["clock_ms"], 30_000);
    assert_eq!(host.until("game_update").await["clock_ms"], 30_000);

    tokio::time::advance(Duration::from_millis(5_250)).await;
    let (mut spectator, watching) = server.join(room_code, "Watcher").await;
    assert_eq!(watching["game"]["clock_ms"], 24_750);
    assert_eq!(
        watching["game"]["view"]["payload"]["perspective"],
        "spectator"
    );
    let mut rejoined = server.connect().await;
    rejoined
        .send(json!({"type":"rejoin_room","room_code":room_code,"token":joined["token"]}))
        .await;
    assert_eq!(rejoined.until("joined").await["game"]["clock_ms"], 24_750);

    rejoined.send(json!({"type":"host_skip"})).await;
    for client in [&mut rejoined, &mut spectator] {
        let update = client.until("game_update").await;
        assert_eq!(update["seq"], 1);
        assert_eq!(update["clock_ms"], 30_000);
    }
}

#[tokio::test(start_paused = true)]
async fn cats_can_start_and_complete_a_turn_over_websocket() {
    let server = TestServer::new(Config {
        game_seed: Some(23),
        ..Config::default()
    })
    .await;
    let mut host = server.connect().await;
    host.send(json!({"type":"create_room","game":"cats","nickname":"Host"}))
        .await;
    let joined = host.until("joined").await;
    let room_code = joined["room_code"].as_str().unwrap().to_owned();
    let host_token = joined["token"].as_str().unwrap().to_owned();

    // Host can toggle expansion settings while alone in the waiting room
    host.send(json!({
        "type": "update_settings",
        "settings": {
            "game": "cats",
            "payload": { "imploding": false, "streaking": true, "barking": true }
        }
    }))
    .await;
    host.state(|room| room["settings"]["payload"]["imploding"] == false)
        .await;

    let (mut guest, _) = server.join(&room_code, "Guest").await;

    host.send(json!({
        "type": "update_settings",
        "settings": {
            "game": "cats",
            "payload": { "imploding": true, "streaking": true, "barking": true }
        }
    }))
    .await;
    host.state(|room| room["settings"]["game"] == "cats").await;
    guest.state(|room| room["settings"]["game"] == "cats").await;

    host.send(json!({"type":"start_game"})).await;
    let started = host.until("game_started").await;
    let guest_started = guest.until("game_started").await;
    assert!(started.get("clock_ms").is_none());
    assert!(guest_started.get("clock_ms").is_none());
    assert_eq!(started["seq"], 0);
    assert_eq!(started["view"]["game"], "cats");
    assert_eq!(guest_started["view"]["game"], "cats");
    assert!(started["view"]["payload"]["view"]["hand"].is_array());
    assert!(
        started["view"]["payload"]["view"]["table"]["settings"]["imploding"].as_bool()
            == Some(true)
    );

    let turn = started["view"]["payload"]["view"]["table"]["decision"]["player"]
        .as_u64()
        .unwrap() as usize;
    let actor = if turn == 0 { &mut host } else { &mut guest };
    actor
        .send(json!({"type":"game_action","action":{"game":"cats","payload":{"type":"draw"}}}))
        .await;
    let mut update = actor.until("game_update").await;
    while update["seq"] == 0 {
        update = actor.until("game_update").await;
    }
    assert_eq!(update["seq"], 1);
    assert_eq!(update["update"]["game"], "cats");
    assert!(update.get("clock_ms").is_none());

    // Rejoin preserves current snapshot seq
    let mut rejoined = server.connect().await;
    rejoined
        .send(json!({"type":"rejoin_room","room_code":room_code,"token":host_token}))
        .await;
    let snap = rejoined.until("joined").await;
    assert_eq!(snap["game"]["seq"], 1);
    assert_eq!(snap["game"]["view"]["game"], "cats");
    assert!(snap["game"].get("clock_ms").is_none());

    // Host can end game and return to waiting
    rejoined.send(json!({"type":"end_game"})).await;
    rejoined.state(|room| room["phase"] == "waiting").await;
    guest.state(|room| room["phase"] == "waiting").await;
}

#[tokio::test(start_paused = true)]
async fn mismatched_action_tags_preserve_the_bang_session() {
    let mut table = Table::new(4, 42).await;
    let (player, action) = bang::default_action(&table.state).unwrap();
    for game in ["uno", "werewolf", "unknown"] {
        let client = table.clients[player.0].as_mut().unwrap();
        client
            .send(json!({"type":"game_action","action":{"game":game,"payload":action}}))
            .await;
        // Scaffold action enums are empty: these tags cannot decode any action.
        rejected(client, "invalid_message").await;
    }
    table.rejoin(player.0).await;
    table.skip(0).await;
}
