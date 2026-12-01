
const { Pool } = require("pg");

// CONEXIÓN A NEON

if (!process.env.DATABASE_URL) {
  throw new Error("Falta configurar DATABASE_URL.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
  console.error("Error inesperado en PostgreSQL:", error);
});

// VERIFICAR CONEXIÓN

async function createInitialDB() {
  const result = await pool.query("SELECT 1 AS connected");

  if (result.rows[0].connected !== 1) {
    throw new Error("No se pudo conectar con Neon.");
  }

  console.log("Conexión con Neon establecida.");
}

// LEER TODA LA BASE DE DATOS

async function readDB() {
  const client = await pool.connect();

  try {
    const groupsResult = await client.query(`
      SELECT id, name
      FROM tournament_groups
      ORDER BY name
    `);

    const teamsResult = await client.query(`
      SELECT id, group_id, name
      FROM teams
      ORDER BY name
    `);

    const matchesResult = await client.query(`
      SELECT
        id,
        group_id AS "groupId",
        home_group_id AS "homeGroupId",
        away_group_id AS "awayGroupId",
        home_team_id AS "homeTeamId",
        away_team_id AS "awayTeamId",
        home_goals AS "homeGoals",
        away_goals AS "awayGoals",
        match_date::text AS date,
        round_name AS round,
        created_at AS "createdAt"
      FROM matches
      ORDER BY created_at DESC
    `);

    const groups = groupsResult.rows.map(group => ({
      ...group,
      teams: teamsResult.rows
        .filter(team => team.group_id === group.id)
        .map(team => ({
          id: team.id,
          name: team.name
        }))
    }));

    return {
      groups,
      matches: matchesResult.rows
    };

  } finally {
    client.release();
  }
}

// GUARDAR TODA LA BASE DE DATOS

// Esta función mantiene compatibilidad con la estructura
// anterior mientras adaptamos las rutas del servidor.

async function writeDB(data) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query("DELETE FROM matches");
    await client.query("DELETE FROM teams");
    await client.query("DELETE FROM tournament_groups");

    for (const group of data.groups || []) {
      await client.query(
        `INSERT INTO tournament_groups (id, name)
         VALUES ($1, $2)`,
        [group.id, group.name]
      );

      for (const team of group.teams || []) {
        await client.query(
          `INSERT INTO teams (id, group_id, name)
           VALUES ($1, $2, $3)`,
          [team.id, group.id, team.name]
        );
      }
    }

    for (const match of data.matches || []) {
      const homeGroupId = match.homeGroupId || match.groupId;
      const awayGroupId = match.awayGroupId || match.groupId;

      await client.query(
        `INSERT INTO matches (
          id,
          group_id,
          home_group_id,
          away_group_id,
          home_team_id,
          away_team_id,
          home_goals,
          away_goals,
          match_date,
          round_name,
          created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          match.id,
          match.groupId || homeGroupId,
          homeGroupId,
          awayGroupId,
          match.homeTeamId,
          match.awayTeamId,
          Number(match.homeGoals),
          Number(match.awayGoals),
          match.date,
          match.round || "",
          match.createdAt || new Date().toISOString()
        ]
      );
    }

    await client.query("COMMIT");

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;

  } finally {
    client.release();
  }
}

// NORMALIZAR NOMBRE DEL GRUPO

function normalizeGroupName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 40) || null;
}

// VALIDAR MARCADOR

function validateScore(value) {
  return (
    Number.isInteger(Number(value)) &&
    String(value).trim() !== "" &&
    Number(value) >= 0 &&
    Number(value) <= 99
  );
}

// CALCULAR TABLA DE POSICIONES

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

    if (homeGoals > awayGoals) {
      if (home) {
        home.pg++;
        home.pts += 3;
      }

      if (away) away.pp++;

    } else if (homeGoals < awayGoals) {
      if (away) {
        away.pg++;
        away.pts += 3;
      }

      if (home) home.pp++;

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

  teams.forEach(team => {
    team.dg = team.gf - team.gc;
  });

  return teams.sort((a, b) =>
    b.pts - a.pts ||
    b.dg - a.dg ||
    b.gf - a.gf ||
    b.pg - a.pg ||
    a.name.localeCompare(b.name, "es")
  );
}

module.exports = {
  pool,
  createInitialDB,
  readDB,
  writeDB,
  getStandings,
  normalizeGroupName,
  validateScore
};
