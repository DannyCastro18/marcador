
require("dotenv").config();

const express = require("express");
const path = require("path");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const {
  readDB,
  writeDB,
  createInitialDB,
  getStandings,
  normalizeGroupName,
  validateScore
} = require("./src/database");

const app = express();

const PORT = process.env.PORT || 8080;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 24) {
  console.error("Configura JWT_SECRET en .env con al menos 24 caracteres.");
  process.exit(1);
}

/* CONFIGURACIÓN DEL SERVIDOR */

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

app.use(express.static(
  path.join(__dirname, "public")
));

/* LIMITAR INTENTOS DE INICIO DE SESIÓN */

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: "Demasiados intentos. Intenta de nuevo en 15 minutos."
  }
});

/* VERIFICAR ADMINISTRADOR */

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

function publicGroup(group) {
  const db = readDB();

  return {
    id: group.id,
    name: group.name,
    teams: getStandings(group, db.matches)
  };
}

/* VERIFICAR SERVIDOR */

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "Mundialito Los Andes"
  });
});

/* INICIAR SESIÓN */

app.post("/api/auth/login", loginLimiter, (req, res) => {
  const { username, password } = req.body || {};

  const expectedUser = process.env.ADMIN_USER || "admin";
  const configuredPassword = process.env.ADMIN_PASSWORD || "";

  if (!configuredPassword) {
    return res.status(503).json({
      error: "Falta configurar ADMIN_PASSWORD en .env."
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

app.get("/api/groups", (req, res) => {
  const db = readDB();

  res.json(
    db.groups.map(group => publicGroup(group))
  );
});

/* OBTENER UN GRUPO */

app.get("/api/groups/:id", (req, res) => {
  const db = readDB();

  const group = db.groups.find(
    item => item.id === req.params.id
  );

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  res.json(publicGroup(group));
});

/* OBTENER PARTIDOS */

app.get("/api/matches", (req, res) => {
  const db = readDB();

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
});

/* CREAR GRUPO */

app.post("/api/groups", requireAdmin, (req, res) => {
  const name = normalizeGroupName(req.body?.name);
  const db = readDB();

  if (!name) {
    return res.status(400).json({
      error: "Escribe un nombre de grupo."
    });
  }

  if (db.groups.some(
    group => group.name.toLowerCase() === name.toLowerCase()
  )) {
    return res.status(409).json({
      error: "Ya existe ese grupo."
    });
  }

  const group = {
    id: `grp_${Date.now()}`,
    name,
    teams: []
  };

  db.groups.push(group);

  writeDB(db);

  res.status(201).json(publicGroup(group));
});

/* CAMBIAR NOMBRE DEL GRUPO */

app.patch("/api/groups/:id", requireAdmin, (req, res) => {
  const db = readDB();

  const group = db.groups.find(
    item => item.id === req.params.id
  );

  const name = normalizeGroupName(req.body?.name);

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  if (!name) {
    return res.status(400).json({
      error: "Nombre inválido."
    });
  }

  group.name = name;

  writeDB(db);

  res.json(publicGroup(group));
});

/* AGREGAR EQUIPO */

app.post("/api/groups/:id/teams", requireAdmin, (req, res) => {
  const db = readDB();

  const group = db.groups.find(
    item => item.id === req.params.id
  );

  const name = String(req.body?.name || "")
    .trim()
    .slice(0, 60);

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  if (!name) {
    return res.status(400).json({
      error: "Escribe el nombre del equipo."
    });
  }

  if (group.teams.some(
    team => team.name.toLowerCase() === name.toLowerCase()
  )) {
    return res.status(409).json({
      error: "Ese equipo ya existe."
    });
  }

  group.teams.push({
    id: `team_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name
  });

  writeDB(db);

  res.status(201).json(publicGroup(group));
});

/* EDITAR EQUIPO */

app.patch("/api/groups/:id/teams/:teamId", requireAdmin, (req, res) => {
  const db = readDB();

  const group = db.groups.find(
    item => item.id === req.params.id
  );

  const name = String(req.body?.name || "")
    .trim()
    .slice(0, 60);

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  const team = group.teams.find(
    item => item.id === req.params.teamId
  );

  if (!team) {
    return res.status(404).json({
      error: "Equipo no encontrado."
    });
  }

  if (!name) {
    return res.status(400).json({
      error: "Nombre inválido."
    });
  }

  if (group.teams.some(
    item => item.id !== team.id &&
      item.name.toLowerCase() === name.toLowerCase()
  )) {
    return res.status(409).json({
      error: "Ya existe otro equipo con ese nombre."
    });
  }

  team.name = name;

  writeDB(db);

  res.json(publicGroup(group));
});

/* ELIMINAR EQUIPO */

app.delete("/api/groups/:id/teams/:teamId", requireAdmin, (req, res) => {
  const db = readDB();

  const group = db.groups.find(
    item => item.id === req.params.id
  );

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  const team = group.teams.find(
    item => item.id === req.params.teamId
  );

  if (!team) {
    return res.status(404).json({
      error: "Equipo no encontrado."
    });
  }

  const hasMatches = db.matches.some(match =>
    (
      (match.homeGroupId || match.groupId) === group.id &&
      match.homeTeamId === team.id
    ) ||
    (
      (match.awayGroupId || match.groupId) === group.id &&
      match.awayTeamId === team.id
    )
  );

  if (hasMatches) {
    return res.status(409).json({
      error: "El equipo tiene partidos. Elimina primero esos resultados."
    });
  }

  group.teams = group.teams.filter(
    item => item.id !== team.id
  );

  writeDB(db);

  res.json({ ok: true });
});

/* REGISTRAR RESULTADO ENTRE GRUPOS */

app.post("/api/matches", requireAdmin, (req, res) => {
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

  const db = readDB();

  const localGroupId = homeGroupId || groupId;
  const visitorGroupId = awayGroupId || groupId;

  const homeGroup = db.groups.find(
    group => group.id === localGroupId
  );

  const awayGroup = db.groups.find(
    group => group.id === visitorGroupId
  );

  if (!homeGroup || !awayGroup) {
    return res.status(404).json({
      error: "Selecciona los grupos local y visitante."
    });
  }

  const validHomeTeam = homeGroup.teams.some(
    team => team.id === homeTeamId
  );

  const validAwayTeam = awayGroup.teams.some(
    team => team.id === awayTeamId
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

  const match = {
    id: `match_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    groupId: localGroupId,
    homeGroupId: localGroupId,
    awayGroupId: visitorGroupId,
    homeTeamId,
    awayTeamId,
    homeGoals: Number(homeGoals),
    awayGoals: Number(awayGoals),
    date: date || new Date().toISOString().slice(0, 10),
    round: String(round || "").trim().slice(0, 50),
    createdAt: new Date().toISOString()
  };

  db.matches.push(match);

  writeDB(db);

  res.status(201).json(match);
});

/* ELIMINAR PARTIDO */

app.delete("/api/matches/:id", requireAdmin, (req, res) => {
  const db = readDB();

  const previousCount = db.matches.length;

  db.matches = db.matches.filter(
    match => match.id !== req.params.id
  );

  if (previousCount === db.matches.length) {
    return res.status(404).json({
      error: "Partido no encontrado."
    });
  }

  writeDB(db);

  res.json({ ok: true });
});

/* ELIMINAR RESULTADOS QUE INVOLUCREN AL GRUPO */

app.delete("/api/groups/:id/matches", requireAdmin, (req, res) => {
  const db = readDB();

  const group = db.groups.find(
    item => item.id === req.params.id
  );

  if (!group) {
    return res.status(404).json({
      error: "Grupo no encontrado."
    });
  }

  db.matches = db.matches.filter(match =>
    (match.homeGroupId || match.groupId) !== group.id &&
    (match.awayGroupId || match.groupId) !== group.id
  );

  writeDB(db);

  res.json({ ok: true });
});

/* EXPORTAR RESULTADOS A CSV */

app.get("/api/export.csv", requireAdmin, (req, res) => {
  const db = readDB();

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
});

/* CARGAR PÁGINA PRINCIPAL */

app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

/* INICIAR SERVIDOR */

createInitialDB();

app.listen(PORT, () => {
  console.log(`Mundialito Los Andes: http://localhost:${PORT}`);
});
