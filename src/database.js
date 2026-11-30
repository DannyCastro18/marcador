
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

/* CREAR BASE DE DATOS INICIAL */

function createInitialDB() {
  if (fs.existsSync(DB_FILE)) return;

  fs.mkdirSync(DATA_DIR, { recursive: true });

  const groups = ["Grupo A", "Grupo B"].map((name, index) => ({
    id: `group_${index + 1}`,
    name,
    teams: Array.from({ length: 4 }, (_, i) => ({
      id: `team_${index + 1}_${i + 1}`,
      name: `Equipo ${String.fromCharCode(65 + index)}${i + 1}`
    }))
  }));

  writeDB({
    groups,
    matches: []
  });
}

/* LEER BASE DE DATOS */

function readDB() {
  createInitialDB();

  return JSON.parse(
    fs.readFileSync(DB_FILE, "utf8")
  );
}

/* GUARDAR BASE DE DATOS */

function writeDB(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const temp = `${DB_FILE}.tmp`;

  fs.writeFileSync(
    temp,
    JSON.stringify(data, null, 2),
    "utf8"
  );

  fs.renameSync(temp, DB_FILE);
}

/* NORMALIZAR NOMBRE DEL GRUPO */

function normalizeGroupName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 40) || null;
}

/* VALIDAR MARCADOR */

function validateScore(value) {
  return (
    Number.isInteger(Number(value)) &&
    String(value).trim() !== "" &&
    Number(value) >= 0 &&
    Number(value) <= 99
  );
}

/* CALCULAR TABLA DE POSICIONES */

function getStandings(group, allMatches) {
  const teams = group.teams.map(team => ({
    ...team,
    pj: 0,
    pg: 0,
    pe: 0,
    pp: 0,
    gf: 0,
    gc: 0,
    dg: 0,
    pts: 0
  }));

  const byId = new Map(
    teams.map(team => [team.id, team])
  );

  const groupMatches = allMatches.filter(match =>
    (match.homeGroupId || match.groupId) === group.id ||
    (match.awayGroupId || match.groupId) === group.id
  );

  for (const match of groupMatches) {
    const homeGroupId = match.homeGroupId || match.groupId;
    const awayGroupId = match.awayGroupId || match.groupId;

    const home = homeGroupId === group.id
      ? byId.get(match.homeTeamId)
      : null;

    const away = awayGroupId === group.id
      ? byId.get(match.awayTeamId)
      : null;

    if (!home && !away) continue;

    const homeGoals = Number(match.homeGoals);
    const awayGoals = Number(match.awayGoals);

    /* ESTADÍSTICAS DE GOLES */

    if (home) {
      home.pj++;
      home.gf += homeGoals;
      home.gc += awayGoals;
    }

    if (away) {
      away.pj++;
      away.gf += awayGoals;
      away.gc += homeGoals;
    }

    /* RESULTADO DEL PARTIDO */

    if (homeGoals > awayGoals) {
      if (home) {
        home.pg++;
        home.pts += 3;
      }

      if (away) {
        away.pp++;
      }

    } else if (homeGoals < awayGoals) {
      if (away) {
        away.pg++;
        away.pts += 3;
      }

      if (home) {
        home.pp++;
      }

    } else {
      if (home) {
        home.pe++;
        home.pts++;
      }

      if (away) {
        away.pe++;
        away.pts++;
      }
    }
  }

  /* DIFERENCIA DE GOLES */

  teams.forEach(team => {
    team.dg = team.gf - team.gc;
  });

  /* ORDENAR CLASIFICACIÓN */

  return teams.sort((a, b) =>
    b.pts - a.pts ||
    b.dg - a.dg ||
    b.gf - a.gf ||
    b.pg - a.pg ||
    a.name.localeCompare(b.name, "es")
  );
}

module.exports = {
  readDB,
  writeDB,
  createInitialDB,
  getStandings,
  normalizeGroupName,
  validateScore
};
