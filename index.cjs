// index.cjs — MDCL Discord Bot (Discord.js v14)

require("dotenv").config();
const fs = require("fs");
const {
  Client, GatewayIntentBits, Collection, REST, Routes,
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder,
  ButtonBuilder, ButtonStyle, ChannelType, PermissionsBitField
} = require("discord.js");

// ── Config ────────────────────────────────────────────────────────────────────
const TOKEN     = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID  = process.env.GUILD_ID;

if (!TOKEN || !CLIENT_ID || !GUILD_ID) {
  console.error("FATAL: Missing TOKEN, CLIENT_ID, or GUILD_ID.");
  process.exit(1);
}

const LEAGUE_HOST_CHANNEL = "1478757205699203082";
const LEAGUE_HOST_ROLE    = "1478393978964414625";
const LEAGUES_PING_ROLE   = "1476982714178474074";
const GIVEAWAY_HOST_ROLE  = "1477003240569700452";
const GIVEAWAY_CHANNELS   = ["1476903371624419400", "1476906626400125020"];
const EVENT_HOST_ROLE     = "1479088956435070996";
const EVENT_CHANNEL       = "1476903881849180172";
const GENERAL_CHANNEL     = "1476890438945210471";

const BONUS_ROLES = [
  { id: "1478394187593416756", name: "Server Booster", entries: 5 },
  { id: "1478394081234391041", name: "Mega Donator",   entries: 4 },
  { id: "1478393945603047656", name: "Funder",         entries: 3 }
];

// ── Rank Tiers ────────────────────────────────────────────────────────────────
const RANK_TIERS = [
  { name: "Bronze",      min: 0    },
  { name: "Silver",      min: 100  },
  { name: "Gold",        min: 300  },
  { name: "Platinum",    min: 600  },
  { name: "Diamond",     min: 1000 },
  { name: "Master",      min: 1500 },
  { name: "Grandmaster", min: 2000 }
];

// ── Colors ────────────────────────────────────────────────────────────────────
const COLOR = {
  PRIMARY: 0x2B2D31,
  SUCCESS: 0x23A55A,
  WARNING: 0xF0B132,
  DANGER:  0xDA373C,
  ACCENT:  0x5865F2,
  NEUTRAL: 0x4E5058,
  GOLD:    0xF1C40F,
  EVENT:   0x9B59B6
};

// ── Database ──────────────────────────────────────────────────────────────────
const DB_FILE = "database.json";
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, "{}");
let db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));

function saveDB() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

function getUser(id) {
  if (!db[id]) {
    db[id] = { xp: 0, level: 1, totalMessages: 0, dailyMessages: {}, monthlyMessages: {} };
    saveDB();
  }
  return db[id];
}

function addXP(id, amount) {
  const user = getUser(id);
  user.xp += amount;
  if (user.xp >= user.level * 100) user.level++;
  saveDB();
  return user;
}

function trackMessages(id) {
  const user  = getUser(id);
  const today = new Date().toISOString().split("T")[0];
  const month = today.substring(0, 7);
  user.totalMessages = (user.totalMessages || 0) + 1;
  if (!user.dailyMessages)   user.dailyMessages   = {};
  if (!user.monthlyMessages) user.monthlyMessages = {};
  user.dailyMessages[today]   = (user.dailyMessages[today]   || 0) + 1;
  user.monthlyMessages[month] = (user.monthlyMessages[month] || 0) + 1;
  Object.keys(user.dailyMessages).sort().slice(0, -7).forEach(d => delete user.dailyMessages[d]);
  Object.keys(user.monthlyMessages).sort().slice(0, -3).forEach(m => delete user.monthlyMessages[m]);
  saveDB();
}

function getRankTier(xp) {
  let tier = RANK_TIERS[0].name;
  for (const t of RANK_TIERS) { if (xp >= t.min) tier = t.name; }
  return tier;
}

// ── League Helpers ────────────────────────────────────────────────────────────
function getHostedLeagues() {
  if (!db._hostedLeagues) { db._hostedLeagues = {}; saveDB(); }
  return db._hostedLeagues;
}

function generateId(len = 6) {
  return Math.random().toString(36).substring(2, 2 + len).toUpperCase();
}

function getPlayerCount(format) { return parseInt(format[0]) * 2; }

// ── Giveaway Helpers ──────────────────────────────────────────────────────────
function getGiveaways() {
  if (!db._giveaways) { db._giveaways = {}; saveDB(); }
  return db._giveaways;
}

const pendingGiveaways = new Map();
const giveawayTimers   = new Map();

function parseDuration(str) {
  const match = str.trim().match(/^(\d+)\s*(m|h|d)$/i);
  if (!match) return null;
  const v = parseInt(match[1]), u = match[2].toLowerCase();
  if (u === "m") return v * 60 * 1000;
  if (u === "h") return v * 60 * 60 * 1000;
  if (u === "d") return v * 24 * 60 * 60 * 1000;
  return null;
}

function pickWinners(participants, count) {
  const pool = [];
  for (const [uid, entries] of Object.entries(participants))
    for (let i = 0; i < entries; i++) pool.push(uid);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const winners = [], seen = new Set();
  for (const uid of pool) {
    if (!seen.has(uid)) { winners.push(uid); seen.add(uid); }
    if (winners.length >= count) break;
  }
  return winners;
}

function buildGiveawayEmbed(giveaway, ended = false) {
  const totalEntries = Object.values(giveaway.participants).reduce((a, b) => a + b, 0);
  const uniqueCount  = Object.keys(giveaway.participants).length;
  const hasReq       = giveaway.requiredDailyMessages || giveaway.requiredMonthlyMessages || giveaway.requiredTotalMessages;

  let desc = "";
  if (!ended) desc += `Click the **Enter** button to participate!\n\n`;
  desc += `**Winners:** ${giveaway.winners}\n`;
  desc += `**${ended ? "Ended" : "Ends"}:** <t:${Math.floor(giveaway.endsAt / 1000)}:R>\n\n`;
  desc += `**Bonus Entries**\n`;
  for (const r of BONUS_ROLES) desc += `<@&${r.id}> — ${r.entries} entries\n`;

  if (hasReq) {
    desc += `\n**Requirements**\n`;
    if (giveaway.requiredDailyMessages)   desc += `Daily Messages: **${giveaway.requiredDailyMessages}**\n`;
    if (giveaway.requiredMonthlyMessages) desc += `Monthly Messages: **${giveaway.requiredMonthlyMessages}**\n`;
    if (giveaway.requiredTotalMessages)   desc += `Total Messages: **${giveaway.requiredTotalMessages}**\n`;
    if (giveaway.bypassRoles.length > 0)
      desc += `Bypass Roles: ${giveaway.bypassRoles.map(r => `<@&${r}>`).join(", ")}\n`;
  }

  if (giveaway.requiredRoleId) desc += `\n**Required Role:** <@&${giveaway.requiredRoleId}>\n`;
  if (giveaway.winnerRoleId)   desc += `\n**Winner Role:** <@&${giveaway.winnerRoleId}>\n`;
  desc += `\n**Participants:** ${uniqueCount} (${totalEntries} total entries)\n`;
  desc += `**Hosted by:** <@${giveaway.hostId}>`;

  if (ended) {
    desc += giveaway.winnersList && giveaway.winnersList.length > 0
      ? `\n\n**Winners:**\n${giveaway.winnersList.map(w => `<@${w}>`).join("  ")}`
      : `\n\n**No winners** — not enough participants.`;
  }

  return new EmbedBuilder()
    .setColor(ended ? COLOR.NEUTRAL : COLOR.GOLD)
    .setTitle(giveaway.prize)
    .setDescription(desc)
    .setTimestamp(giveaway.endsAt);
}

async function updateGiveawayEmbed(giveaway) {
  try {
    const guild   = await client.guilds.fetch(giveaway.guildId);
    const channel = await guild.channels.fetch(giveaway.channelId);
    const msg     = await channel.messages.fetch(giveaway.messageId);
    await msg.edit({
      embeds: [buildGiveawayEmbed(giveaway)],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`gw_enter_${giveaway.id}`).setLabel("Enter").setStyle(ButtonStyle.Primary)
      )]
    });
  } catch (e) { console.error("updateGiveawayEmbed:", e.message); }
}

async function endGiveaway(giveawayId) {
  const giveaways = getGiveaways();
  const giveaway  = giveaways[giveawayId];
  if (!giveaway || giveaway.status !== "active") return;

  giveaway.status      = "ended";
  giveaway.winnersList = pickWinners(giveaway.participants, giveaway.winners);
  saveDB();

  try {
    const guild   = await client.guilds.fetch(giveaway.guildId);
    const channel = await guild.channels.fetch(giveaway.channelId);
    const msg     = await channel.messages.fetch(giveaway.messageId);
    await msg.edit({ embeds: [buildGiveawayEmbed(giveaway, true)], components: [] });
    if (giveaway.winnersList.length > 0) {
      await channel.send(
        `The giveaway for **${giveaway.prize}** has ended.\n` +
        `Winner${giveaway.winnersList.length > 1 ? "s" : ""}: ${giveaway.winnersList.map(w => `<@${w}>`).join("  ")}`
      );
    } else {
      await channel.send(`The giveaway for **${giveaway.prize}** has ended with no valid participants.`);
    }
  } catch (e) { console.error("endGiveaway embed:", e.message); }

  for (const winnerId of giveaway.winnersList) {
    try {
      const guild  = await client.guilds.fetch(giveaway.guildId);
      const member = await guild.members.fetch(winnerId);
      await member.send(
        `Congratulations! You've won the giveaway of **${giveaway.prize}** in the server: **MDCL | Midnight Duels Competitive League**`
      );
      if (giveaway.winnerRoleId) await member.roles.add(giveaway.winnerRoleId);
    } catch (e) { console.error(`endGiveaway DM ${winnerId}:`, e.message); }
  }

  giveawayTimers.delete(giveawayId);
}

function scheduleGiveaway(giveaway) {
  const remaining = giveaway.endsAt - Date.now();
  if (remaining <= 0) { endGiveaway(giveaway.id); return; }
  const t = setTimeout(() => endGiveaway(giveaway.id), remaining);
  giveawayTimers.set(giveaway.id, t);
}

function scheduleAllGiveaways() {
  for (const g of Object.values(getGiveaways())) {
    if (g.status === "active") scheduleGiveaway(g);
  }
}

// ── Event Helpers ─────────────────────────────────────────────────────────────
function getActiveEvent() { return db._activeEvent || null; }

function parseRange(str) {
  const match = str.trim().match(/^(\d+)\s*[-–]\s*(\d+)$/);
  if (!match) return null;
  const min = parseInt(match[1]), max = parseInt(match[2]);
  if (min >= max || min < 0) return null;
  return { min, max };
}

function randomInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

let pendingEventConfig = null; // one pending event at a time (in-memory only)

function buildEventEmbed(ev, status = "active") {
  const endedLine = status === "ended" ? "\n\n**This event has ended.**" : "";
  const desc =
    `**Host:** <@${ev.hostId}>\n` +
    `**Funder:** ${ev.funder}\n` +
    `**Prize:** ${ev.prize}\n` +
    `**Range:** ${ev.rangeMin}–${ev.rangeMax}\n\n` +
    `**How Does the Event Work?**\n` +
    `In This Event, you'll try to guess a randomly selected number within the given range.\n` +
    `The first person to guess the correct number wins the prize for this event! ` +
    `And you cannot say more than 2 numbers at once!\n\n` +
    `**Where to participate:** <#${GENERAL_CHANNEL}>` +
    endedLine;

  return new EmbedBuilder()
    .setColor(status === "ended" ? COLOR.NEUTRAL : COLOR.EVENT)
    .setTitle("Guess the Number — Event")
    .setDescription(desc)
    .setTimestamp();
}

async function lockGeneral(guild) {
  try {
    const ch = await guild.channels.fetch(GENERAL_CHANNEL);
    await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: false });
  } catch (e) { console.error("lockGeneral:", e.message); }
}

async function unlockGeneral(guild) {
  try {
    const ch = await guild.channels.fetch(GENERAL_CHANNEL);
    await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: null });
  } catch (e) { console.error("unlockGeneral:", e.message); }
}

// ── Discord Client ────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ]
});
client.commands = new Collection();

// ── League Utilities ──────────────────────────────────────────────────────────
function buildProgressBar(filled, total) {
  const blocks = 10, f = Math.round((filled / total) * blocks);
  return `[${"█".repeat(f)}${"░".repeat(blocks - f)}]`;
}

function buildLobbyEmbed(league) {
  const filled = league.players.length, total = league.totalSpots;
  const spotsLeft = total - filled, isFull = spotsLeft === 0;
  return new EmbedBuilder()
    .setColor(isFull ? COLOR.WARNING : COLOR.SUCCESS)
    .setTitle(`League Lobby  |  ${league.id}`)
    .setDescription(
      isFull
        ? `**Lobby is full.** The match thread has been notified.`
        : `Join via \`/joinleague id:${league.id}\` or the button below.\nYou will be added to a private match thread upon joining.`
    )
    .addFields(
      { name: "Format",    value: league.format,                                              inline: true },
      { name: "Type",      value: league.type,                                                inline: true },
      { name: "Perks",     value: league.perks,                                               inline: true },
      { name: "Region",    value: league.region,                                              inline: true },
      { name: "Host",      value: `<@${league.hostId}>`,                                      inline: true },
      { name: "Players",   value: `${filled} / ${total}  ${buildProgressBar(filled, total)}`, inline: false },
      { name: "League ID", value: `\`${league.id}\``,                                        inline: true },
      { name: "Status",    value: isFull ? "Full" : `${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} open`, inline: true }
    )
    .setFooter({ text: `To cancel: /cancelleague id:${league.id}` })
    .setTimestamp();
}

async function updateLobbyMessage(league) {
  try {
    const guild     = await client.guilds.fetch(league.guildId);
    const channel   = await guild.channels.fetch(league.channelId);
    const msg       = await channel.messages.fetch(league.messageId);
    const spotsLeft = league.totalSpots - league.players.length;
    const isFull    = spotsLeft === 0;
    await msg.edit({
      embeds: [buildLobbyEmbed(league)],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`join_${league.id}`)
          .setLabel(isFull ? "Lobby Full" : `Join  —  ${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} remaining`)
          .setStyle(isFull ? ButtonStyle.Secondary : ButtonStyle.Primary)
          .setDisabled(isFull)
      )]
    });
  } catch (e) { console.error("updateLobbyMessage:", e.message); }
}

async function handleJoin(interaction, leagueId) {
  const leagues = getHostedLeagues();
  const league  = leagues[leagueId];

  if (!league || league.status !== "open")
    return interaction.reply({ content: `No active league found with ID **${leagueId}**.`, flags: 64 });
  if (league.players.includes(interaction.user.id))
    return interaction.reply({ content: `You are already in league **${leagueId}**.`, flags: 64 });

  league.players.push(interaction.user.id);
  saveDB();

  const spotsLeft = league.totalSpots - league.players.length;
  if (league.threadId) {
    try {
      const guild  = await client.guilds.fetch(league.guildId);
      const thread = await guild.channels.fetch(league.threadId);
      await thread.members.add(interaction.user.id);
      await thread.send(`<@${interaction.user.id}> joined the lobby.  **${spotsLeft}** spot${spotsLeft === 1 ? "" : "s"} remaining.`);
    } catch (e) { console.error("handleJoin thread:", e.message); }
  }

  await interaction.reply({ content: `You have joined league **${leagueId}**. Check your private match thread.`, flags: 64 });
  await updateLobbyMessage(league);

  if (league.players.length >= league.totalSpots) {
    league.status = "started";
    saveDB();
    if (league.threadId) {
      try {
        const guild   = await client.guilds.fetch(league.guildId);
        const thread  = await guild.channels.fetch(league.threadId);
        const mentions = league.players.map(id => `<@${id}>`).join("  ");
        await thread.send({
          embeds: [new EmbedBuilder()
            .setColor(COLOR.ACCENT)
            .setTitle(`League ${league.id}  —  Match Starting`)
            .setDescription(`All spots have been filled. The match is ready to begin.\n\n${mentions}`)
            .addFields(
              { name: "Format", value: league.format, inline: true },
              { name: "Type",   value: league.type,   inline: true },
              { name: "Perks",  value: league.perks,  inline: true },
              { name: "Region", value: league.region,  inline: true },
              { name: "Host",   value: `<@${league.hostId}>`, inline: true }
            )
            .setFooter({ text: `League ID: ${league.id}` })
            .setTimestamp()
          ]
        });
      } catch (e) { console.error("handleJoin full notify:", e.message); }
    }
  }
}

// ── /rank ─────────────────────────────────────────────────────────────────────
const rankCommand = {
  data: new SlashCommandBuilder().setName("rank").setDescription("View your current rank, XP, and level"),
  async execute(interaction) {
    const user = getUser(interaction.user.id);
    const tier = getRankTier(user.xp);
    const next = RANK_TIERS.find(t => t.min > user.xp);
    await interaction.reply({
      embeds: [new EmbedBuilder()
        .setColor(COLOR.ACCENT)
        .setAuthor({ name: interaction.user.username, iconURL: interaction.user.displayAvatarURL() })
        .setTitle("Player Rank")
        .addFields(
          { name: "Rank Tier", value: tier,               inline: true },
          { name: "Level",     value: String(user.level), inline: true },
          { name: "XP",        value: String(user.xp),   inline: true },
          { name: "Progress",  value: next ? `${next.min - user.xp} XP until **${next.name}**` : "Maximum rank achieved.", inline: false }
        )
        .setTimestamp()
      ]
    });
  }
};

// ── /leaderboard ──────────────────────────────────────────────────────────────
const leaderboardCommand = {
  data: new SlashCommandBuilder().setName("leaderboard").setDescription("View the top 10 players by XP"),
  async execute(interaction) {
    db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    const sorted = Object.entries(db)
      .filter(([k]) => !k.startsWith("_"))
      .sort((a, b) => b[1].xp - a[1].xp)
      .slice(0, 10);
    if (!sorted.length) return interaction.reply({ content: "No player data yet.", flags: 64 });
    const desc = sorted.map(([id, d], i) =>
      `\`#${String(i + 1).padStart(2, "0")}\`  <@${id}>  —  **${d.xp} XP**  |  Level ${d.level}  |  ${getRankTier(d.xp)}`
    ).join("\n");
    await interaction.reply({
      embeds: [new EmbedBuilder()
        .setColor(COLOR.PRIMARY)
        .setTitle("Leaderboard")
        .setDescription(desc)
        .setFooter({ text: "Ranked by total XP" })
        .setTimestamp()
      ]
    });
  }
};

// ── /hostleague ───────────────────────────────────────────────────────────────
const hostLeagueCommand = {
  data: new SlashCommandBuilder()
    .setName("hostleague")
    .setDescription("Open a new competitive league lobby")
    .addStringOption(opt => opt.setName("format").setDescription("Match format").setRequired(true)
      .addChoices({ name: "2v2", value: "2v2" }, { name: "3v3", value: "3v3" }, { name: "4v4", value: "4v4" }))
    .addStringOption(opt => opt.setName("type").setDescription("Match type").setRequired(true)
      .addChoices({ name: "Swift Game", value: "Swift Game" }, { name: "War Game", value: "War Game" }))
    .addStringOption(opt => opt.setName("perks").setDescription("Perks setting").setRequired(true)
      .addChoices({ name: "Perks", value: "Perks" }, { name: "No Perks", value: "No Perks" }))
    .addStringOption(opt => opt.setName("region").setDescription("Server region").setRequired(true)
      .addChoices(
        { name: "Europe",        value: "Europe"        },
        { name: "Asia",          value: "Asia"          },
        { name: "North America", value: "North America" },
        { name: "South America", value: "South America" },
        { name: "Oceania",       value: "Oceania"       }
      )),
  async execute(interaction) {
    if (interaction.channelId !== LEAGUE_HOST_CHANNEL)
      return interaction.reply({ content: `Leagues can only be hosted in <#${LEAGUE_HOST_CHANNEL}>.`, flags: 64 });
    if (!interaction.member.roles.cache.has(LEAGUE_HOST_ROLE))
      return interaction.reply({ content: `You do not have permission to host leagues. The **League Host** role is required.`, flags: 64 });

    const format = interaction.options.getString("format");
    const type   = interaction.options.getString("type");
    const perks  = interaction.options.getString("perks");
    const region = interaction.options.getString("region");
    const totalSpots = getPlayerCount(format);
    const leagueId   = generateId();
    const leagues    = getHostedLeagues();

    const existing = Object.values(leagues).find(l => l.hostId === interaction.user.id && l.status === "open");
    if (existing)
      return interaction.reply({ content: `You already have an active lobby (**${existing.id}**). Cancel it first with \`/cancelleague id:${existing.id}\`.`, flags: 64 });

    leagues[leagueId] = {
      id: leagueId, hostId: interaction.user.id, hostTag: interaction.user.tag,
      format, type, perks, region, totalSpots,
      players: [interaction.user.id], status: "open",
      guildId: interaction.guildId, channelId: interaction.channelId,
      messageId: null, threadId: null, createdAt: Date.now()
    };
    saveDB();

    const spotsLeft = totalSpots - 1;
    const response  = await interaction.reply({
      embeds: [buildLobbyEmbed(leagues[leagueId])],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`join_${leagueId}`)
          .setLabel(`Join  —  ${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} remaining`)
          .setStyle(ButtonStyle.Primary)
      )],
      withResponse: true
    });

    leagues[leagueId].messageId = response.resource.message.id;
    saveDB();

    try {
      await interaction.channel.send(`<@&${LEAGUES_PING_ROLE}> — A new league lobby has opened. ID: \`${leagueId}\``);
    } catch (e) { console.error("hostleague ping:", e.message); }

    try {
      const thread = await interaction.channel.threads.create({
        name: `League ${leagueId}  |  ${format}  ${type}`,
        type: ChannelType.PrivateThread,
        invitable: false,
        reason: `League ${leagueId} by ${interaction.user.tag}`
      });
      leagues[leagueId].threadId = thread.id;
      saveDB();
      await thread.members.add(interaction.user.id);
      await thread.send({
        embeds: [new EmbedBuilder()
          .setColor(COLOR.SUCCESS)
          .setTitle(`League ${leagueId}  —  Match Thread`)
          .setDescription(
            `Welcome, <@${interaction.user.id}>.\nPlayers will be added as they join.\n\n` +
            `**Lobby:** <#${interaction.channelId}>\n**ID:** \`${leagueId}\``
          )
          .addFields(
            { name: "Format",    value: format,  inline: true },
            { name: "Type",      value: type,    inline: true },
            { name: "Perks",     value: perks,   inline: true },
            { name: "Region",    value: region,   inline: true },
            { name: "Host",      value: `<@${interaction.user.id}>`, inline: true },
            { name: "Capacity",  value: `1 / ${totalSpots}`, inline: true },
            { name: "League ID", value: `\`${leagueId}\``, inline: true }
          )
          .setFooter({ text: `Cancel: /cancelleague id:${leagueId}` })
          .setTimestamp()
        ]
      });
    } catch (e) { console.error("hostleague thread:", e.message); }
  }
};

// ── /joinleague ───────────────────────────────────────────────────────────────
const joinLeagueCommand = {
  data: new SlashCommandBuilder()
    .setName("joinleague")
    .setDescription("Join an open league lobby by ID")
    .addStringOption(opt => opt.setName("id").setDescription("League ID").setRequired(true)),
  async execute(interaction) {
    await handleJoin(interaction, interaction.options.getString("id").toUpperCase());
  }
};

// ── /cancelleague ─────────────────────────────────────────────────────────────
const cancelLeagueCommand = {
  data: new SlashCommandBuilder()
    .setName("cancelleague")
    .setDescription("Cancel your active league lobby")
    .addStringOption(opt => opt.setName("id").setDescription("League ID").setRequired(true)),
  async execute(interaction) {
    if (!interaction.member.roles.cache.has(LEAGUE_HOST_ROLE))
      return interaction.reply({ content: `Only members with the **League Host** role can cancel leagues.`, flags: 64 });

    const leagueId = interaction.options.getString("id").toUpperCase();
    const leagues  = getHostedLeagues();
    const league   = leagues[leagueId];

    if (!league || league.status !== "open")
      return interaction.reply({ content: `No active league found with ID **${leagueId}**.`, flags: 64 });
    if (league.hostId !== interaction.user.id)
      return interaction.reply({ content: `Only the host may cancel this league.`, flags: 64 });

    league.status = "cancelled";
    saveDB();

    try {
      const guild   = await client.guilds.fetch(league.guildId);
      const channel = await guild.channels.fetch(league.channelId);
      const msg     = await channel.messages.fetch(league.messageId);
      await msg.edit({
        embeds: [new EmbedBuilder()
          .setColor(COLOR.DANGER)
          .setTitle(`League ${leagueId}  —  Cancelled`)
          .setDescription(`This lobby was cancelled by the host.`)
          .addFields(
            { name: "Format", value: league.format, inline: true },
            { name: "Type",   value: league.type,   inline: true },
            { name: "Perks",  value: league.perks,  inline: true },
            { name: "Region", value: league.region,  inline: true },
            { name: "Host",   value: `<@${league.hostId}>`, inline: true }
          )
          .setTimestamp()
        ],
        components: []
      });
    } catch (e) { console.error("cancelleague lobby:", e.message); }

    if (league.threadId) {
      try {
        const guild  = await client.guilds.fetch(league.guildId);
        const thread = await guild.channels.fetch(league.threadId);
        await thread.delete();
      } catch (e) { console.error("cancelleague thread delete:", e.message); }
    }

    await interaction.reply({ content: `League **${leagueId}** has been cancelled.`, flags: 64 });
  }
};

// ── /giveaway ─────────────────────────────────────────────────────────────────
const giveawayCommand = {
  data: new SlashCommandBuilder()
    .setName("giveaway")
    .setDescription("Giveaway management")
    .addSubcommand(sub => sub
      .setName("create")
      .setDescription("Create a new giveaway")
      .addStringOption(opt  => opt.setName("prize").setDescription("What is being given away").setRequired(true))
      .addIntegerOption(opt => opt.setName("winners").setDescription("Number of winners").setRequired(true).setMinValue(1))
      .addStringOption(opt  => opt.setName("duration").setDescription("Duration e.g. 30m, 2h, 1d").setRequired(true))
      .addStringOption(opt  => opt.setName("channel").setDescription("Channel to post in").setRequired(true)
        .addChoices(
          { name: "▫-🎉•server-giveaways", value: "1476903371624419400" },
          { name: "▫-🎉•flash-giveaways",  value: "1476906626400125020" }
        )
      )
      .addIntegerOption(opt => opt.setName("required_daily_messages").setDescription("Min messages required today").setMinValue(1))
      .addIntegerOption(opt => opt.setName("required_monthly_messages").setDescription("Min messages required this month").setMinValue(1))
      .addIntegerOption(opt => opt.setName("required_total_messages").setDescription("Min total messages required").setMinValue(1))
      .addRoleOption(opt    => opt.setName("bypass_role_1").setDescription("Role that bypasses message requirements"))
      .addRoleOption(opt    => opt.setName("bypass_role_2").setDescription("Additional bypass role"))
      .addRoleOption(opt    => opt.setName("bypass_role_3").setDescription("Additional bypass role"))
      .addRoleOption(opt    => opt.setName("required_role").setDescription("Role required to enter"))
      .addRoleOption(opt    => opt.setName("winner_role").setDescription("Role assigned to winner(s)"))
    )
    .addSubcommand(sub => sub
      .setName("delete")
      .setDescription("Delete an active giveaway")
      .addStringOption(opt => opt.setName("id").setDescription("Giveaway ID").setRequired(true))
    )
    .addSubcommand(sub => sub
      .setName("edit")
      .setDescription("Edit an active giveaway")
      .addStringOption(opt  => opt.setName("id").setDescription("Giveaway ID").setRequired(true))
      .addStringOption(opt  => opt.setName("prize").setDescription("New prize"))
      .addIntegerOption(opt => opt.setName("winners").setDescription("New winner count").setMinValue(1))
      .addStringOption(opt  => opt.setName("add_time").setDescription("Extra time to add e.g. 1h, 30m"))
    ),

  async execute(interaction) {
    if (!interaction.member.roles.cache.has(GIVEAWAY_HOST_ROLE))
      return interaction.reply({ content: `You do not have permission to manage giveaways. The **Giveaway Host** role is required.`, flags: 64 });

    const sub = interaction.options.getSubcommand();

    if (sub === "create") {
      const prize    = interaction.options.getString("prize");
      const winners  = interaction.options.getInteger("winners");
      const durStr   = interaction.options.getString("duration");
      const chanId   = interaction.options.getString("channel");
      const duration = parseDuration(durStr);

      if (!duration)
        return interaction.reply({ content: `Invalid duration. Use formats like **30m**, **2h**, or **1d**.`, flags: 64 });

      const bypassRoles = [
        interaction.options.getRole("bypass_role_1"),
        interaction.options.getRole("bypass_role_2"),
        interaction.options.getRole("bypass_role_3")
      ].filter(Boolean).map(r => r.id);

      const requiredRole = interaction.options.getRole("required_role");
      const winnerRole   = interaction.options.getRole("winner_role");
      const reqDaily     = interaction.options.getInteger("required_daily_messages")   || null;
      const reqMonthly   = interaction.options.getInteger("required_monthly_messages") || null;
      const reqTotal     = interaction.options.getInteger("required_total_messages")   || null;

      const pendingId = generateId(8);
      pendingGiveaways.set(pendingId, {
        prize, winners, duration, channelId: chanId,
        hostId: interaction.user.id, guildId: interaction.guildId,
        requiredDailyMessages: reqDaily, requiredMonthlyMessages: reqMonthly,
        requiredTotalMessages: reqTotal, bypassRoles,
        requiredRoleId: requiredRole ? requiredRole.id : null,
        winnerRoleId:   winnerRole   ? winnerRole.id   : null
      });
      setTimeout(() => pendingGiveaways.delete(pendingId), 5 * 60 * 1000);

      let previewDesc = `**Prize:** ${prize}\n**Winners:** ${winners}\n**Duration:** ${durStr}\n**Channel:** <#${chanId}>\n`;
      if (reqDaily)           previewDesc += `**Required Daily Messages:** ${reqDaily}\n`;
      if (reqMonthly)         previewDesc += `**Required Monthly Messages:** ${reqMonthly}\n`;
      if (reqTotal)           previewDesc += `**Required Total Messages:** ${reqTotal}\n`;
      if (bypassRoles.length) previewDesc += `**Bypass Roles:** ${bypassRoles.map(r => `<@&${r}>`).join(", ")}\n`;
      if (requiredRole)       previewDesc += `**Required Role:** <@&${requiredRole.id}>\n`;
      if (winnerRole)         previewDesc += `**Winner Role:** <@&${winnerRole.id}>\n`;

      return interaction.reply({
        embeds: [new EmbedBuilder()
          .setColor(COLOR.GOLD)
          .setTitle("Giveaway Preview")
          .setDescription(previewDesc)
          .setFooter({ text: "This preview expires in 5 minutes." })
        ],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`gw_save_${pendingId}`).setLabel("Save").setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`gw_edit_${pendingId}`).setLabel("Edit").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`gw_cancel_${pendingId}`).setLabel("Cancel").setStyle(ButtonStyle.Danger)
        )],
        flags: 64
      });
    }

    if (sub === "delete") {
      const gwId      = interaction.options.getString("id").toUpperCase();
      const giveaways = getGiveaways();
      const giveaway  = giveaways[gwId];

      if (!giveaway || giveaway.status !== "active")
        return interaction.reply({ content: `No active giveaway found with ID **${gwId}**.`, flags: 64 });

      giveaway.status = "deleted";
      saveDB();
      const timer = giveawayTimers.get(gwId);
      if (timer) { clearTimeout(timer); giveawayTimers.delete(gwId); }

      try {
        const guild   = await client.guilds.fetch(giveaway.guildId);
        const channel = await guild.channels.fetch(giveaway.channelId);
        const msg     = await channel.messages.fetch(giveaway.messageId);
        await msg.delete();
      } catch (e) { console.error("giveaway delete msg:", e.message); }

      return interaction.reply({ content: `Giveaway **${gwId}** has been deleted.`, flags: 64 });
    }

    if (sub === "edit") {
      const gwId      = interaction.options.getString("id").toUpperCase();
      const giveaways = getGiveaways();
      const giveaway  = giveaways[gwId];

      if (!giveaway || giveaway.status !== "active")
        return interaction.reply({ content: `No active giveaway found with ID **${gwId}**.`, flags: 64 });

      const newPrize   = interaction.options.getString("prize");
      const newWinners = interaction.options.getInteger("winners");
      const addTime    = interaction.options.getString("add_time");

      if (newPrize)   giveaway.prize   = newPrize;
      if (newWinners) giveaway.winners = newWinners;
      if (addTime) {
        const ms = parseDuration(addTime);
        if (!ms) return interaction.reply({ content: `Invalid time format. Use e.g. **1h**, **30m**.`, flags: 64 });
        giveaway.endsAt += ms;
        const timer = giveawayTimers.get(gwId);
        if (timer) clearTimeout(timer);
        scheduleGiveaway(giveaway);
      }

      saveDB();
      await updateGiveawayEmbed(giveaway);
      return interaction.reply({ content: `Giveaway **${gwId}** has been updated.`, flags: 64 });
    }
  }
};

// ── /hostevent ────────────────────────────────────────────────────────────────
const hostEventCommand = {
  data: new SlashCommandBuilder()
    .setName("hostevent")
    .setDescription("Host a server event")
    .addStringOption(opt => opt.setName("type").setDescription("Type of event").setRequired(true)
      .addChoices({ name: "Guess the Number", value: "guess_the_number" })
    )
    .addStringOption(opt => opt.setName("range").setDescription("Number range e.g. 1-1000 or 200-300").setRequired(true))
    .addStringOption(opt => opt.setName("prize").setDescription("Prize for the winner").setRequired(true))
    .addStringOption(opt => opt.setName("funder").setDescription("Who is funding this event").setRequired(true)),

  async execute(interaction) {
    if (interaction.channelId !== EVENT_CHANNEL)
      return interaction.reply({ content: `Events can only be hosted in <#${EVENT_CHANNEL}>.`, flags: 64 });
    if (!interaction.member.roles.cache.has(EVENT_HOST_ROLE))
      return interaction.reply({ content: `You do not have permission to host events. The **Event Host** role is required.`, flags: 64 });

    if (getActiveEvent())
      return interaction.reply({ content: `There is already an active event running. Use \`/endevent [id]\` to end it first.`, flags: 64 });

    const rangeStr = interaction.options.getString("range");
    const prize    = interaction.options.getString("prize");
    const funder   = interaction.options.getString("funder");
    const range    = parseRange(rangeStr);

    if (!range)
      return interaction.reply({ content: `Invalid range format. Use something like **1-1000** or **200-300** (min must be less than max).`, flags: 64 });

    const secretNumber = randomInt(range.min, range.max);
    const eventId      = generateId();

    pendingEventConfig = {
      id: eventId,
      hostId: interaction.user.id,
      guildId: interaction.guildId,
      funder, prize,
      rangeMin: range.min,
      rangeMax: range.max,
      secretNumber
    };

    // DM the host the event ID and secret number
    try {
      await interaction.user.send(
        `Your Guess the Number event is ready.\n` +
        `**Event ID:** \`${eventId}\`\n` +
        `**Secret number:** ${secretNumber}\n` +
        `**Range:** ${range.min}–${range.max}\n` +
        `**Prize:** ${prize}\n\n` +
        `Press **Start** in the event channel to begin.\n` +
        `To end the event later, use \`/endevent id:${eventId}\`.`
      );
    } catch (e) {
      console.error("hostevent DM:", e.message);
    }

    const previewDesc =
      `**Event ID:** \`${eventId}\`\n` +
      `**Host:** <@${interaction.user.id}>\n` +
      `**Funder:** ${funder}\n` +
      `**Prize:** ${prize}\n` +
      `**Range:** ${range.min}–${range.max}\n\n` +
      `The secret number and event ID have been sent to you via DM.\nPress **Start** when you are ready, or **Cancel** to abort.`;

    await interaction.reply({
      embeds: [new EmbedBuilder()
        .setColor(COLOR.EVENT)
        .setTitle("Event Preview — Guess the Number")
        .setDescription(previewDesc)
      ],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("event_start").setLabel("Start").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("event_cancel").setLabel("Cancel").setStyle(ButtonStyle.Danger)
      )],
      flags: 64
    });
  }
};

// ── /endevent ─────────────────────────────────────────────────────────────────
const endEventCommand = {
  data: new SlashCommandBuilder()
    .setName("endevent")
    .setDescription("End an active event and unlock general chat")
    .addStringOption(opt => opt.setName("id").setDescription("Event ID").setRequired(true)),

  async execute(interaction) {
    if (!interaction.member.roles.cache.has(EVENT_HOST_ROLE))
      return interaction.reply({ content: `You do not have permission to end events.`, flags: 64 });

    const inputId = interaction.options.getString("id").toUpperCase();
    const ev      = getActiveEvent();

    if (!ev)
      return interaction.reply({ content: `There is no active event to end.`, flags: 64 });
    if (ev.id !== inputId)
      return interaction.reply({ content: `Event ID **${inputId}** does not match the active event (\`${ev.id}\`).`, flags: 64 });

    await doEndEvent(interaction.guild);
    await interaction.reply({ content: `Event \`${inputId}\` has been ended and general chat has been unlocked.`, flags: 64 });
  }
};

async function doEndEvent(guild) {
  const ev = getActiveEvent();
  if (!ev) return;

  // Update event message to show ended
  try {
    const eventCh = await guild.channels.fetch(EVENT_CHANNEL);
    if (ev.eventMessageId) {
      const msg = await eventCh.messages.fetch(ev.eventMessageId);
      await msg.edit({ embeds: [buildEventEmbed(ev, "ended")], components: [] });
    }
  } catch (e) { console.error("doEndEvent event msg:", e.message); }

  // Unlock general chat
  await unlockGeneral(guild);

  db._activeEvent = null;
  saveDB();
}

// ── Register Commands ─────────────────────────────────────────────────────────
client.commands.set(rankCommand.data.name,         rankCommand);
client.commands.set(leaderboardCommand.data.name,  leaderboardCommand);
client.commands.set(hostLeagueCommand.data.name,   hostLeagueCommand);
client.commands.set(joinLeagueCommand.data.name,   joinLeagueCommand);
client.commands.set(cancelLeagueCommand.data.name, cancelLeagueCommand);
client.commands.set(giveawayCommand.data.name,     giveawayCommand);
client.commands.set(hostEventCommand.data.name,    hostEventCommand);
client.commands.set(endEventCommand.data.name,     endEventCommand);

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  try {
    console.log("Registering slash commands...");
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
      body: [
        rankCommand.data.toJSON(),
        leaderboardCommand.data.toJSON(),
        hostLeagueCommand.data.toJSON(),
        joinLeagueCommand.data.toJSON(),
        cancelLeagueCommand.data.toJSON(),
        giveawayCommand.data.toJSON(),
        hostEventCommand.data.toJSON(),
        endEventCommand.data.toJSON()
      ]
    });
    console.log("Slash commands registered.");
  } catch (err) { console.error("registerCommands:", err); }
}

// ── Giveaway Entry Handler ────────────────────────────────────────────────────
async function handleGiveawayEntry(interaction, giveawayId) {
  await interaction.deferReply({ flags: 64 });

  const giveaways = getGiveaways();
  const giveaway  = giveaways[giveawayId];

  if (!giveaway || giveaway.status !== "active")
    return interaction.editReply({ content: "This giveaway is no longer active." });

  if (giveaway.participants[interaction.user.id] !== undefined) {
    const e = giveaway.participants[interaction.user.id];
    return interaction.editReply({ content: `You are already entered with **${e}** ${e === 1 ? "entry" : "entries"}.` });
  }

  const guild  = await client.guilds.fetch(giveaway.guildId);
  const member = await guild.members.fetch(interaction.user.id).catch(() => null);
  if (!member) return interaction.editReply({ content: "Could not verify your server membership." });

  if (giveaway.requiredRoleId && !member.roles.cache.has(giveaway.requiredRoleId))
    return interaction.editReply({ content: `You must have the <@&${giveaway.requiredRoleId}> role to enter.` });

  const hasBypass = giveaway.bypassRoles.some(r => member.roles.cache.has(r));
  if (!hasBypass) {
    const user  = getUser(interaction.user.id);
    const today = new Date().toISOString().split("T")[0];
    const month = today.substring(0, 7);
    if (giveaway.requiredDailyMessages) {
      const count = (user.dailyMessages && user.dailyMessages[today]) || 0;
      if (count < giveaway.requiredDailyMessages)
        return interaction.editReply({ content: `You need **${giveaway.requiredDailyMessages}** messages today to enter. You have **${count}**.` });
    }
    if (giveaway.requiredMonthlyMessages) {
      const count = (user.monthlyMessages && user.monthlyMessages[month]) || 0;
      if (count < giveaway.requiredMonthlyMessages)
        return interaction.editReply({ content: `You need **${giveaway.requiredMonthlyMessages}** messages this month. You have **${count}**.` });
    }
    if (giveaway.requiredTotalMessages) {
      const count = user.totalMessages || 0;
      if (count < giveaway.requiredTotalMessages)
        return interaction.editReply({ content: `You need **${giveaway.requiredTotalMessages}** total messages to enter. You have **${count}**.` });
    }
  }

  let entries = 1;
  for (const r of BONUS_ROLES) { if (member.roles.cache.has(r.id)) entries += r.entries; }

  giveaway.participants[interaction.user.id] = entries;
  saveDB();
  await updateGiveawayEmbed(giveaway);
  return interaction.editReply({
    content: `You have entered with **${entries}** ${entries === 1 ? "entry" : "entries"}. Good luck.`
  });
}

// ── Events ────────────────────────────────────────────────────────────────────
client.on("ready", () => {
  console.log(`Online as ${client.user.tag}`);
  scheduleAllGiveaways();
  // If bot restarted mid-event, mark it as ended (can't recover secret number from memory)
  if (db._activeEvent) {
    console.log("Warning: active event found on startup — it will need to be restarted with /hostevent.");
    db._activeEvent = null;
    saveDB();
  }
});

client.on("interactionCreate", async interaction => {
  if (interaction.isChatInputCommand()) {
    const cmd = client.commands.get(interaction.commandName);
    if (!cmd) return;
    try { await cmd.execute(interaction); }
    catch (err) {
      console.error("slash cmd error:", err);
      try {
        if (!interaction.replied && !interaction.deferred)
          await interaction.reply({ content: "An error occurred.", flags: 64 });
      } catch (_) {}
    }
    return;
  }

  if (interaction.isButton()) {
    const id = interaction.customId;

    // ── League join ────────────────────────────────────────────────────────
    if (id.startsWith("join_")) {
      await handleJoin(interaction, id.replace("join_", ""));
      return;
    }

    // ── Giveaway enter ─────────────────────────────────────────────────────
    if (id.startsWith("gw_enter_")) {
      await handleGiveawayEntry(interaction, id.replace("gw_enter_", ""));
      return;
    }

    // ── Giveaway save ──────────────────────────────────────────────────────
    if (id.startsWith("gw_save_")) {
      const pendingId = id.replace("gw_save_", "");
      const config    = pendingGiveaways.get(pendingId);
      if (!config)
        return interaction.reply({ content: "This preview has expired. Run `/giveaway create` again.", flags: 64 });

      const gwId    = generateId();
      const endsAt  = Date.now() + config.duration;
      const giveaway = { id: gwId, ...config, endsAt, status: "active", participants: {}, winnersList: [], messageId: null };
      const giveaways = getGiveaways();
      giveaways[gwId] = giveaway;
      saveDB();
      pendingGiveaways.delete(pendingId);

      try {
        const guild   = await client.guilds.fetch(config.guildId);
        const channel = await guild.channels.fetch(config.channelId);
        const msg = await channel.send({
          embeds: [buildGiveawayEmbed(giveaway)],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`gw_enter_${gwId}`).setLabel("Enter").setStyle(ButtonStyle.Primary)
          )]
        });
        giveaways[gwId].messageId = msg.id;
        saveDB();
        scheduleGiveaway(giveaways[gwId]);

        await interaction.update({
          embeds: [new EmbedBuilder()
            .setColor(COLOR.SUCCESS)
            .setTitle("Giveaway Created")
            .setDescription(`Giveaway **${gwId}** is now live in <#${config.channelId}>.\nID: \`${gwId}\``)
          ],
          components: []
        });
      } catch (e) {
        console.error("gw_save:", e.message);
        try { await interaction.reply({ content: "Failed to post the giveaway. Check bot permissions in that channel.", flags: 64 }); } catch (_) {}
      }
      return;
    }

    // ── Giveaway edit (preview) ────────────────────────────────────────────
    if (id.startsWith("gw_edit_")) {
      return interaction.reply({
        content: "To adjust settings, click **Cancel** and re-run `/giveaway create` with updated options.",
        flags: 64
      });
    }

    // ── Giveaway cancel (preview) ──────────────────────────────────────────
    if (id.startsWith("gw_cancel_")) {
      pendingGiveaways.delete(id.replace("gw_cancel_", ""));
      return interaction.update({
        embeds: [new EmbedBuilder().setColor(COLOR.DANGER).setTitle("Cancelled").setDescription("The giveaway was not created.")],
        components: []
      });
    }

    // ── Event start ────────────────────────────────────────────────────────
    if (id === "event_start") {
      if (!pendingEventConfig || pendingEventConfig.hostId !== interaction.user.id)
        return interaction.reply({ content: "No pending event found, or you are not the host.", flags: 64 });
      if (getActiveEvent())
        return interaction.reply({ content: "An event is already active.", flags: 64 });

      const ev = { ...pendingEventConfig, eventMessageId: null, status: "active" };
      pendingEventConfig = null;

      try {
        const guild      = await client.guilds.fetch(ev.guildId);
        const eventCh    = await guild.channels.fetch(EVENT_CHANNEL);
        const eventEmbed = buildEventEmbed(ev, "active");

        const msg = await eventCh.send({
          content: `@everyone`,
          embeds:  [eventEmbed],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("event_end").setLabel("End Event").setStyle(ButtonStyle.Danger)
          )],
          allowedMentions: { parse: ["everyone"] }
        });

        ev.eventMessageId = msg.id;
        db._activeEvent   = ev;
        saveDB();

        await interaction.update({
          embeds: [new EmbedBuilder()
            .setColor(COLOR.SUCCESS)
            .setTitle("Event Started")
            .setDescription(`The event is now live. Players can guess in <#${GENERAL_CHANNEL}>.`)
          ],
          components: []
        });
      } catch (e) {
        console.error("event_start:", e.message);
        try { await interaction.reply({ content: "Failed to start the event. Check bot permissions.", flags: 64 }); } catch (_) {}
      }
      return;
    }

    // ── Event cancel (preview) ─────────────────────────────────────────────
    if (id === "event_cancel") {
      if (pendingEventConfig && pendingEventConfig.hostId === interaction.user.id)
        pendingEventConfig = null;
      return interaction.update({
        embeds: [new EmbedBuilder().setColor(COLOR.DANGER).setTitle("Event Cancelled").setDescription("The event was not started.")],
        components: []
      });
    }

    // ── Event end (button on live embed) ───────────────────────────────────
    if (id === "event_end") {
      const ev = getActiveEvent();
      if (!ev)
        return interaction.reply({ content: "No active event found.", flags: 64 });
      if (!interaction.member.roles.cache.has(EVENT_HOST_ROLE))
        return interaction.reply({ content: "You do not have permission to end events.", flags: 64 });

      await interaction.deferReply({ flags: 64 });
      await doEndEvent(interaction.guild);
      return interaction.editReply({ content: `Event \`${ev.id}\` has been ended and general chat has been unlocked.` });
    }
  }
});

// ── Message Handler ───────────────────────────────────────────────────────────
client.on("messageCreate", async msg => {
  if (msg.author.bot) return;

  addXP(msg.author.id, 10);
  trackMessages(msg.author.id);

  // Guess the Number event check
  if (msg.channelId !== GENERAL_CHANNEL) return;
  const ev = getActiveEvent();
  if (!ev || ev.status !== "active") return;

  const numbers = [...msg.content.matchAll(/\b(\d+)\b/g)].map(m => parseInt(m[1]));
  if (!numbers.length) return;

  // Warn if more than 2 numbers
  if (numbers.length > 2) {
    try { await msg.reply("You cannot guess more than 2 numbers at once!"); } catch (_) {}
    return;
  }

  if (numbers.includes(ev.secretNumber)) {
    // Mark as won but keep active so host must manually end with /endevent
    ev.status = "won";
    db._activeEvent = ev;
    saveDB();

    // Lock general chat
    try {
      await lockGeneral(msg.guild);
    } catch (e) { console.error("lock general:", e.message); }

    // DM the host
    try {
      const host = await client.users.fetch(ev.hostId);
      await host.send(
        `**${msg.author.username}** has won the event! The number **${ev.secretNumber}** was guessed!\n` +
        `Use \`/endevent id:${ev.id}\` to officially end the event and unlock general chat.`
      );
    } catch (e) { console.error("event winner DM:", e.message); }

    // Announce in event channel
    try {
      const eventCh = await msg.guild.channels.fetch(EVENT_CHANNEL);
      await eventCh.send(
        `The number **${ev.secretNumber}** was guessed by **${msg.author.username}**!\n` +
        `Congratulations <@${msg.author.id}>! Contact the host to claim your prize: **${ev.prize}**\n\n` +
        `General chat is currently locked. The host will unlock it shortly.`
      );
    } catch (e) { console.error("event winner announce:", e.message); }
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
(async () => {
  await registerCommands();
  console.log("Connecting to Discord...");
  await client.login(TOKEN);
})();

