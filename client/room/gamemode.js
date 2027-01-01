import { Color, Vector3 } from 'pixel_combats/basic';
import * as room from 'pixel_combats/room';
import * as vote_types from 'pixel_combats/types/new_game_vote';

const { AreaService, Bots, BotBehavior, Inventory, Map, Players, Properties, Room, Spawns, Teams, Timers, Ui, BreackGraph, Damage, GameMode, BuildBlocksSet, AreaService, AreaViewService, NewGame, NewGameVote } = room;
const SPAWN_TAG = 'zombie-spawn';
const MAX_BOTS = 20;
const PAUSE = 4; // Погибшие занимают места до удаления.
const RECHECK = 15; // Сверяем состояние текущей волны.
const VOTE_TIME = 15;
const hint = Ui.GetContext().Hint;
const rotation = GameMode.Parameters.GetBool("MapRotation20Waves");

function show(text) {
    // До появления IsHost запись подсказки тоже доступна только хозяину.
    if (Room.IsHost !== false && hint.Value !== text) hint.Value = text;
}

const supported = typeof Room.IsHost === 'boolean' &&
    typeof Bots.CreateBehaviorData === 'function' && typeof Bots.SetBehavior === 'function' &&
    typeof Bots.MaxBehaviorBots === 'number' && BotBehavior !== undefined &&
    BotBehavior.Zombie !== undefined && BotBehavior.ZombieKnife !== undefined;

if (Room.IsHost !== false) {
    const inf = GameMode.Parameters.GetBool("InfinityWeapon");
    Inventory.GetContext().MainInfinity.Value = inf;
    Inventory.GetContext().SecondaryInfinity.Value = inf;
    Inventory.GetContext().ExplosiveInfinity.Value = inf;
    Inventory.GetContext().Build.Value = false;
    Inventory.GetContext().BuildInfinity.Value = false;
    Damage.GetContext().FriendlyFire.Value = GameMode.Parameters.GetBool("FriendlyFire");
    Spawns.GetContext().RespawnTime.Value = 1;
    BreackGraph.PlayerBlockBoost = GameMode.Parameters.GetBool("StrongBlocks");
    BreackGraph.OnlyPlayerBlocksDmg = GameMode.Parameters.GetBool("StrongMapBlocks");
    Teams.Add('Survivors', 'УЧАСТНИКИ', new Color(0, 0, 0, 0));
    Teams.Get('Survivors').Spawns.SpawnPointsGroups.Add(1);
    const teamblocks = Teams.Get('Survivors');
    teamblocks.Build.BlocksSet.Value = BuildBlocksSet.Red;
    Inventory.GetContext().Build.Value = GameMode.Parameters.GetBool("PlayerBlocks");
    Inventory.GetContext().BuildInfinity.Value = GameMode.Parameters.GetBool("PlayerBlocks");
    // подсветка спавнов зомби
    const zspawnview = AreaViewService.GetContext().Get('RedTarget');
    zspawnview.Color = new Color(0, 1, 0);
    zspawnview.Area = AreaService.Get('21');
    zspawnview.Tags = ['zombie-spawn'];
    zspawnview.Enable = GameMode.Parameters.GetBool("AreaView");
    // устаревший удалённый параметр режима обороны, удалю в будущем
    /* if (GameMode.Parameters.GetBool("OboronaMode")) {
        Inventory.GetContext().Build = false;
        Inventory.GetContext().Secondary = false;
        Inventory.GetContext().Main = false;
        Inventory.GetContext().Explosive = false;
        Inventory.GetContext().Melee = true;
        BreackGraph.OnlyPlayerBlocksDmg = false;
        } */
}
Teams.OnRequestJoinTeam.Add((player, team) => { if (team.IsActive) team.Add(player); });
Teams.OnPlayerChangeTeam.Add(player => { if (player.Team)
    player.Spawns.Spawn();
    //player.PopUp('Добро пожаловать\nРежим в разработке');
    });

if (!supported) show('ВЕРСИЯ НЕ ПОДДЕРЖИВАЕТСЯ');
else startWaves();

/* function startVote() {
	const variants = [
		new vote_types.SameVariant(),                 // то же, что сейчас
		new vote_types.OnlyUniqueVariants(true, false) // без повторов карт
	];
	if (MapRotation) variants.push(new vote_types.FromOfficialMapLists(3));
	NewGameVote.Start(variants, VoteTime);
}
    NewGameVote.OnResult.Add(function (vote) {
	if (vote.Result === null) return; // победил «пропустить»
	NewGame.RestartGame(vote.Result);
}); */

function restartMap() {
        NewGame.RestartGame(new vote_types.SameVariant());
        }

function startWaves() {
    const timers = Timers.GetContext();
    const next = timers.Get('NextWave');
    const recovery = timers.Get('WaveRecovery');
    const state = Properties.GetContext().Get('ZombieWave');
    const zombie = Bots.CreateBehaviorData(BotBehavior.Zombie);
    const knife = Bots.CreateBehaviorData(BotBehavior.ZombieKnife);
    if (zombie.Team === undefined || knife.Team === undefined) {
        return show('ВЕРСИЯ НЕ ПОДДЕРЖИВАЕТСЯ');
    }
    zombie.Team = knife.Team = 'Zombies';
    let points = [];

    function readMap() {
        const zones = Array.from(AreaService.GetByTag(SPAWN_TAG));
        zones.sort((a, b) => a.Name < b.Name ? -1 : a.Name > b.Name ? 1 : 0);
        points = [];
        for (const zone of zones) {
            const range = zone.Ranges.All[0];
            if (!range) continue;
            points.push(new Vector3(range.Start.x + 0.5, range.Start.y, range.Start.z + 0.5));
            if (points.length === MAX_BOTS) break;
        }
    }
    function waveState() {
        return state.Value ? JSON.parse(state.Value) : { number: 0, ids: [] };
    }
    function spawnWave() {
        if (Room.IsHost !== true || points.length === 0) return;
        if (Bots.Count !== 0) {
            // Не создаём новую группу, пока предыдущая не исчезла у всех.
            if (Bots.Alive.length === 0 && !next.IsStarted) next.Restart(PAUSE);
            return;
        }
        let number = waveState().number + 1;
        if (GameMode.Parameters.GetBool("Always20")) {
            number = 20;
            }
        const count = Math.min(2 + number * 2, MAX_BOTS, Bots.MaxBehaviorBots, points.length); //Bots.MaxBehaviorBots
        const ids = [];
        for (let i = 0; i < count; i++) {
            const bot = Bots.CreateHuman({ Position: points[i] });
            if (!bot) break;
            if (!Bots.SetBehavior(bot, i % 2 === 1 ? knife : zombie)) {
                bot.Destroy();
                break;
            }
            ids.push(bot.Id);
        }
        if (ids.length === 0) return;
        // Номер волны и ID её зомби нужны и следующему хозяину.
        state.Value = JSON.stringify({ number, ids });
        show('НОВАЯ ВОЛНА ' + number + '! ' + ids.length + ' ЗОМБИ');
        if (GameMode.Parameters.GetBool("Always20")) {
            show('НОВАЯ ВОЛНА! 20 ЗОМБИ');
            }
        if (number >= 21) {
            if (GameMode.Parameters.GetBool("Always20") === false) {
                number = 1;
                restartMap();
                }
            }
    }
    function startFirst() {
        if (Room.IsHost === true && points.length && !state.Value) spawnWave();
    }
    function maintain(reportMissing) {
        if (Room.IsHost !== true) return;
        if (!points.length) readMap();
        if (!points.length) {
            if (reportMissing) show('КАРТА НЕ ПОДХОДИТ!');
            return;
        }
        if (!state.Value) {
            if (Players.All.some(player => player.IsAlive)) startFirst();
            return;
        }
        // Запускаем паузу, если волна закончилась в момент смены хозяина.
        if (waveState().ids.every(id => {
            const bot = Bots.Get(id);
            return !bot || !bot.Alive;
        }) && !next.IsStarted) next.Restart(PAUSE);
    }

    function finishIfLast(bot) {
        if (Room.IsHost !== true || !state.Value || next.IsStarted) return;
        const { ids } = waveState();
        if (!ids.includes(bot.Id)) return;
        if (!Bots.Alive.some(other => other.Id !== bot.Id && ids.includes(other.Id))) next.Restart(PAUSE);
    }
    Bots.OnBotDeath.Add(data => finishIfLast(data.Bot));
    Bots.OnBotRemove.Add(finishIfLast);
    next.OnTimer.Add(spawnWave);
    recovery.OnTimer.Add(() => maintain(true));
    Spawns.OnSpawn.Add(startFirst);
    Map.OnLoad.Add(() => { readMap(); maintain(true); });
    readMap();
    maintain(false);
    // Запись действует только у хозяина, обработчики готовы у каждого игрока.
    if (!recovery.IsStarted) recovery.RestartLoop(RECHECK);
}
