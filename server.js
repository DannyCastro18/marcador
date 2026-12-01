
require("dotenv").config();

const express = require("express");
const path = require("path");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const {
  pool,
  createInitialDB,
  readDB,
  getStandings,
  normalizeGroupName,
  validateScore
} = require("./src/database");

const app = express();

const PORT = process.env.PORT || 8080;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 24) {
  throw new Error("Configura JWT_SECRET con al menos 24 caracteres.");
}

/* CONFIGURACIÓN */

app.use(helmet({
  crossOriginResourcePolicy: {
    policy: "cross-origin"
  }
}));

app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map(value => value.trim())
    : true
}));

app.use(express.json({ limit: "1mb" }));

app.use(express.static(path.join(__dirname, "public")));

/* MANEJO DE ERRORES ASÍNCRONOS */

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/* LIMITAR INTENTOS DE LOGIN */

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: "Demasiados intentos. Intenta de nuevo en 15 minutos."
  }
});

/* AUTENTICACIÓN ADMINISTRATIVA */

function requireAdmin(req, res, next) {
  const header = req.headers.authorization || "";

  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  if (!token) {
    return res.status(401).json({
      error: "Debes iniciar sesión como administrador."
    });
  }

  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "Sesión vencida o inválida. Inicia sesión nuevamente."
    });
  }
}

/* FORMATO PÚBLICO DE GRUPO */

function publicGroup(group, matches) {
  return {
    id: group.id,
    name: group.name,
    teams: getStandings(group, matches)
  };
}

/* CONSULTAR GRUPO CON SUS POSICIONES */

async function getPublicGroup(groupId) {
  const db = await readDB();

  const group = db.groups.find(item => item.id === groupId);

  if (!group) return null;

  return publicGroup(group, db.matches);
}

/* VALIDAR QUE UN EQUIPO PERTENEZCA A UN GRUPO */

async function teamBelongsToGroup(teamId, groupId) {
  const result = await pool.query(
    `SELECT id
     FROM teams
     WHERE id = $1 AND group_id = $2`,
    [teamId, groupId]
  );

  return result.rowCount > 0;
}

/* HEALTH CHECK */

app.get("/api/health", asyncHandler(async (req, res) => {
  await pool.query("SELECT 1");

  res.json({
    ok: true,
    service: "Mundialito Los Andes",
    database: "connected"
  });
}));

/* INICIAR SESIÓN */

app.post("/api/auth/login", loginLimiter, (req, res) => {
  const { username, password } = req.body || {};

  const expectedUser = process.env.ADMIN_USER || "admin";
  const configuredPassword = process.env.ADMIN_PASSWORD || "";

  if (!configuredPassword) {
    return res.status(503).json({
      error: "Falta configurar ADMIN_PASSWORD."
    });
  }

  const userOK =
    typeof username === "string" &&
    username === expectedUser;

  const suppliedPassword = Buffer.from(
    typeof password === "string" ? password : ""
  );

  const expectedPassword = Buffer.from(configuredPassword);

  const passwordOK =
    suppliedPassword.length === expectedPassword.length &&
    crypto.timingSafeEqual(suppliedPassword, expectedPassword);

  if (!userOK || !passwordOK) {
    return res.status(401).json({
      error: "Usuario o contraseña incorrectos."
    });
  }

  const token = jwt.sign(
    {
      role: "admin",
      username: expectedUser
    },
    JWT_SECRET,
    {
      expiresIn: "8h"
    }
  );

  res.json({
    token,
    username: expectedUser,
    expiresIn: "8h"
  });
});

/* OBTENER TODOS LOS GRUPOS */

app.get("/api/groups", asyncHandler(async (req, res) => {
  const db = await readDB();

  res.json(
    db.groups.map(group => publicGroup(group, db.matches))
  );
}));

/* OBTENER UN GRUPO */

app.get("/api/groups/:id", asyncHandler(async (req, res) => {
  const group = await getPublicGroup(req.params.id);

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  res.json(group);
}));

/* OBTENER PARTIDOS */

app.get("/api/matches", asyncHandler(async (req, res) => {
  const db = await readDB();

  let list = db.matches;

  if (req.query.groupId) {
    list = list.filter(match =>
      (match.homeGroupId || match.groupId) === req.query.groupId ||
      (match.awayGroupId || match.groupId) === req.query.groupId
    );
  }

  res.json(
    [...list].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    )
  );
}));

/* CREAR GRUPO */

app.post("/api/groups", requireAdmin, asyncHandler(async (req, res) => {
  const name = normalizeGroupName(req.body?.name);

  if (!name) {
    return res.status(400).json({
      error: "Escribe un nombre de grupo."
    });
  }

  const existing = await pool.query(
    `SELECT id FROM tournament_groups
     WHERE LOWER(name) = LOWER($1)`,
    [name]
  );

  if (existing.rowCount) {
    return res.status(409).json({
      error: "Ya existe ese grupo."
    });
  }

  const group = {
    id: `grp_${Date.now()}`,
    name
  };

  await pool.query(
    `INSERT INTO tournament_groups (id, name)
     VALUES ($1, $2)`,
    [group.id, group.name]
  );

  res.status(201).json({
    ...group,
    teams: []
  });
}));

/* CAMBIAR NOMBRE DEL GRUPO */

app.patch("/api/groups/:id", requireAdmin, asyncHandler(async (req, res) => {
  const name = normalizeGroupName(req.body?.name);

  if (!name) {
    return res.status(400).json({
      error: "Nombre inválido."
    });
  }

  const current = await pool.query(
    `SELECT id FROM tournament_groups WHERE id = $1`,
    [req.params.id]
  );

  if (!current.rowCount) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  const duplicate = await pool.query(
    `SELECT id FROM tournament_groups
     WHERE LOWER(name) = LOWER($1) AND id <> $2`,
    [name, req.params.id]
  );

  if (duplicate.rowCount) {
    return res.status(409).json({
      error: "Ya existe ese grupo."
    });
  }

  await pool.query(
    `UPDATE tournament_groups SET name = $1 WHERE id = $2`,
    [name, req.params.id]
  );

  res.json(await getPublicGroup(req.params.id));
}));

/* AGREGAR EQUIPO */

app.post("/api/groups/:id/teams", requireAdmin, asyncHandler(async (req, res) => {
  const groupId = req.params.id;

  const name = String(req.body?.name || "")
    .trim()
    .slice(0, 60);

  if (!name) {
    return res.status(400).json({
      error: "Escribe el nombre del equipo."
    });
  }

  const group = await pool.query(
    `SELECT id FROM tournament_groups WHERE id = $1`,
    [groupId]
  );

  if (!group.rowCount) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  const duplicate = await pool.query(
    `SELECT id FROM teams
     WHERE group_id = $1 AND LOWER(name) = LOWER($2)`,
    [groupId, name]
  );

  if (duplicate.rowCount) {
    return res.status(409).json({
      error: "Ese equipo ya existe."
    });
  }

  const teamId = `team_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  await pool.query(
    `INSERT INTO teams (id, group_id, name)
     VALUES ($1, $2, $3)`,
    [teamId, groupId, name]
  );

  res.status(201).json(await getPublicGroup(groupId));
}));

/* EDITAR EQUIPO */

app.patch("/api/groups/:id/teams/:teamId", requireAdmin, asyncHandler(async (req, res) => {
  const groupId = req.params.id;
  const teamId = req.params.teamId;

  const name = String(req.body?.name || "")
    .trim()
    .slice(0, 60);

  if (!name) {
    return res.status(400).json({
      error: "Nombre inválido."
    });
  }

  const team = await pool.query(
    `SELECT id FROM teams
     WHERE id = $1 AND group_id = $2`,
    [teamId, groupId]
  );

  if (!team.rowCount) {
    return res.status(404).json({
      error: "Equipo no encontrado."
    });
  }

  const duplicate = await pool.query(
    `SELECT id FROM teams
     WHERE group_id = $1
     AND LOWER(name) = LOWER($2)
     AND id <> $3`,
    [groupId, name, teamId]
  );

  if (duplicate.rowCount) {
    return res.status(409).json({
      error: "Ya existe otro equipo con ese nombre."
    });
  }

  await pool.query(
    `UPDATE teams SET name = $1
     WHERE id = $2 AND group_id = $3`,
    [name, teamId, groupId]
  );

  res.json(await getPublicGroup(groupId));
}));

/* ELIMINAR EQUIPO */

app.delete("/api/groups/:id/teams/:teamId", requireAdmin, asyncHandler(async (req, res) => {
  const groupId = req.params.id;
  const teamId = req.params.teamId;

  const team = await pool.query(
    `SELECT id FROM teams
     WHERE id = $1 AND group_id = $2`,
    [teamId, groupId]
  );

  if (!team.rowCount) {
    return res.status(404).json({
      error: "Equipo no encontrado."
    });
  }

  const matches = await pool.query(
    `SELECT id FROM matches
     WHERE (home_group_id = $1 AND home_team_id = $2)
        OR (away_group_id = $1 AND away_team_id = $2)
     LIMIT 1`,
    [groupId, teamId]
  );

  if (matches.rowCount) {
    return res.status(409).json({
      error: "El equipo tiene partidos. Elimina primero esos resultados."
    });
  }

  await pool.query(
    `DELETE FROM teams WHERE id = $1 AND group_id = $2`,
    [teamId, groupId]
  );

  res.json({ ok: true });
}));

/* CREAR PARTIDO */

app.post("/api/matches", requireAdmin, asyncHandler(async (req, res) => {
  const {
    homeGroupId,
    awayGroupId,
    groupId,
    homeTeamId,
    awayTeamId,
    homeGoals,
    awayGoals,
    date,
    round
  } = req.body || {};

  const localGroupId = homeGroupId || groupId;
  const visitorGroupId = awayGroupId || groupId;

  if (!localGroupId || !visitorGroupId) {
    return res.status(400).json({
      error: "Selecciona los grupos local y visitante."
    });
  }

  const groups = await pool.query(
    `SELECT id FROM tournament_groups WHERE id = ANY($1::text[])`,
    [[localGroupId, visitorGroupId]]
  );

  const groupIds = new Set(groups.rows.map(group => group.id));

  if (!groupIds.has(localGroupId) || !groupIds.has(visitorGroupId)) {
    return res.status(404).json({
      error: "Selecciona los grupos local y visitante."
    });
  }

  const validHomeTeam = await teamBelongsToGroup(
    homeTeamId,
    localGroupId
  );

  const validAwayTeam = await teamBelongsToGroup(
    awayTeamId,
    visitorGroupId
  );

  if (!validHomeTeam || !validAwayTeam) {
    return res.status(400).json({
      error: "Selecciona equipos válidos para cada grupo."
    });
  }

  if (
    localGroupId === visitorGroupId &&
    homeTeamId === awayTeamId
  ) {
    return res.status(400).json({
      error: "Un equipo no puede jugar contra sí mismo."
    });
  }

  if (!validateScore(homeGoals) || !validateScore(awayGoals)) {
    return res.status(400).json({
      error: "Los goles deben ser enteros entre 0 y 99."
    });
  }

  const matchDate = date || new Date().toISOString().slice(0, 10);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(matchDate) ||
      Number.isNaN(Date.parse(`${matchDate}T00:00:00Z`))) {
    return res.status(400).json({
      error: "La fecha del partido no es válida."
    });
  }

  const match = {
    id: `match_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    groupId: localGroupId,
    homeGroupId: localGroupId,
    awayGroupId: visitorGroupId,
    homeTeamId,
    awayTeamId,
    homeGoals: Number(homeGoals),
    awayGoals: Number(awayGoals),
    date: matchDate,
    round: String(round || "").trim().slice(0, 50),
    createdAt: new Date().toISOString()
  };

  await pool.query(
    `INSERT INTO matches (
      id, group_id, home_group_id, away_group_id,
      home_team_id, away_team_id, home_goals, away_goals,
      match_date, round_name, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      match.id,
      match.groupId,
      match.homeGroupId,
      match.awayGroupId,
      match.homeTeamId,
      match.awayTeamId,
      match.homeGoals,
      match.awayGoals,
      match.date,
      match.round,
      match.createdAt
    ]
  );

  res.status(201).json(match);
}));

/* EDITAR PARTIDO */

app.patch("/api/matches/:id", requireAdmin, asyncHandler(async (req, res) => {
  const existing = await pool.query(
    `SELECT * FROM matches WHERE id = $1`,
    [req.params.id]
  );

  if (!existing.rowCount) {
    return res.status(404).json({
      error: "Partido no encontrado."
    });
  }

  const current = existing.rows[0];

  const homeGroupId = req.body.homeGroupId ||
    req.body.groupId ||
    current.home_group_id;

  const awayGroupId = req.body.awayGroupId ||
    req.body.groupId ||
    current.away_group_id;

  const homeTeamId = req.body.homeTeamId || current.home_team_id;
  const awayTeamId = req.body.awayTeamId || current.away_team_id;

  const homeGoals = req.body.homeGoals ?? current.home_goals;
  const awayGoals = req.body.awayGoals ?? current.away_goals;

  const date = req.body.date || current.match_date.toISOString().slice(0, 10);
  const round = req.body.round !== undefined
    ? String(req.body.round).trim().slice(0, 50)
    : current.round_name;

  if (!validateScore(homeGoals) || !validateScore(awayGoals)) {
    return res.status(400).json({
      error: "Los goles deben ser enteros entre 0 y 99."
    });
  }

  if (
    homeGroupId === awayGroupId &&
    homeTeamId === awayTeamId
  ) {
    return res.status(400).json({
      error: "Un equipo no puede jugar contra sí mismo."
    });
  }

  const validHomeTeam = await teamBelongsToGroup(
    homeTeamId,
    homeGroupId
  );

  const validAwayTeam = await teamBelongsToGroup(
    awayTeamId,
    awayGroupId
  );

  if (!validHomeTeam || !validAwayTeam) {
    return res.status(400).json({
      error: "Los equipos no pertenecen a los grupos seleccionados."
    });
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return res.status(400).json({
      error: "La fecha del partido no es válida."
    });
  }

  const updated = await pool.query(
    `UPDATE matches SET
      group_id = $1,
      home_group_id = $2,
      away_group_id = $3,
      home_team_id = $4,
      away_team_id = $5,
      home_goals = $6,
      away_goals = $7,
      match_date = $8,
      round_name = $9
    WHERE id = $10
    RETURNING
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
      created_at AS "createdAt"`,
    [
      homeGroupId,
      homeGroupId,
      awayGroupId,
      homeTeamId,
      awayTeamId,
      Number(homeGoals),
      Number(awayGoals),
      date,
      round,
      req.params.id
    ]
  );

  res.json(updated.rows[0]);
}));

/* ELIMINAR PARTIDO */

app.delete("/api/matches/:id", requireAdmin, asyncHandler(async (req, res) => {
  const result = await pool.query(
    `DELETE FROM matches WHERE id = $1 RETURNING id`,
    [req.params.id]
  );

  if (!result.rowCount) {
    return res.status(404).json({
      error: "Partido no encontrado."
    });
  }

  res.json({ ok: true });
}));

/* ELIMINAR TODOS LOS PARTIDOS DE UN GRUPO */

app.delete("/api/groups/:id/matches", requireAdmin, asyncHandler(async (req, res) => {
  const group = await pool.query(
    `SELECT id FROM tournament_groups WHERE id = $1`,
    [req.params.id]
  );

  if (!group.rowCount) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  await pool.query(
    `DELETE FROM matches
     WHERE home_group_id = $1 OR away_group_id = $1`,
    [req.params.id]
  );

  res.json({ ok: true });
}));

/* EXPORTAR RESULTADOS A CSV */

app.get("/api/export.csv", requireAdmin, asyncHandler(async (req, res) => {
  const db = await readDB();

  const rows = [[
    "Grupos",
    "Fecha",
    "Jornada",
    "Equipo local",
    "Goles local",
    "Equipo visitante",
    "Goles visitante"
  ]];

  db.matches.forEach(match => {
    const homeGroup = db.groups.find(
      group => group.id === (match.homeGroupId || match.groupId)
    );

    const awayGroup = db.groups.find(
      group => group.id === (match.awayGroupId || match.groupId)
    );

    const homeTeam = homeGroup?.teams.find(
      team => team.id === match.homeTeamId
    );

    const awayTeam = awayGroup?.teams.find(
      team => team.id === match.awayTeamId
    );

    rows.push([
      `${homeGroup?.name || ""} vs ${awayGroup?.name || ""}`,
      match.date,
      match.round || "",
      homeTeam?.name || "",
      match.homeGoals,
      awayTeam?.name || "",
      match.awayGoals
    ]);
  });

  const csv = "\uFEFF" + rows.map(row =>
    row.map(value =>
      `"${String(value).replace(/"/g, '""')}"`
    ).join(";")
  ).join("\n");

  res.setHeader("Content-Type", "text/csv; charset=utf-8");

  res.setHeader(
    "Content-Disposition",
    "attachment; filename=mundialito-resultados.csv"
  );

  res.send(csv);
}));

/* PÁGINA PRINCIPAL */

app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

/* MANEJO CENTRALIZADO DE ERRORES */

app.use((error, req, res, next) => {
  console.error("Error en la aplicación:", error);

  if (res.headersSent) {
    return next(error);
  }

  if (error.code === "23505") {
    return res.status(409).json({
      error: "Ya existe un registro con esos datos."
    });
  }

  if (error.code === "23503") {
    return res.status(409).json({
      error: "No se puede realizar la operación porque existen registros relacionados."
    });
  }

  res.status(500).json({
    error: "Ocurrió un error interno. Intenta nuevamente."
  });
});

/* INICIAR SERVIDOR LOCAL */

async function startServer() {
  try {
    await createInitialDB();

    app.listen(PORT, () => {
      console.log(`Mundialito Los Andes: http://localhost:${PORT}`);
    });

  } catch (error) {
    console.error("No se pudo iniciar el servidor:", error);
    process.exit(1);
  }
}
// Iniciar servidor cuando se ejecuta localmente
if (require.main === module) {
  startServer();
}

// Exportar Express para Vercel
module.exports = app;
