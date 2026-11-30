const API = "/api";

let groups = [];
let activeGroupId = null;
let matches = [];
let token = sessionStorage.getItem("mundialito_admin_token") || "";

const $ = (selector) => document.querySelector(selector);

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );

async function api(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(API + url, {
    ...options,
    headers,
  });

  const data =
    response.status === 204 ? null : await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401 && token) {
      token = "";
      sessionStorage.removeItem("mundialito_admin_token");
      updateAdminUI();
    }

    throw new Error(data?.error || "Error de comunicación con el servidor.");
  }

  return data;
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");

  clearTimeout(toast.timer);

  toast.timer = setTimeout(() => {
    element.classList.remove("show");
  }, 2800);
}

function currentGroup() {
  return groups.find((group) => group.id === activeGroupId) || groups[0];
}

async function loadAll() {
  const [groupData, matchData] = await Promise.all([
    api("/groups"),
    api("/matches"),
  ]);

  groups = groupData;
  matches = matchData;

  if (!activeGroupId || !groups.some((group) => group.id === activeGroupId)) {
    activeGroupId = groups[0]?.id || null;
  }

  render();
}

/* PESTAÑAS DE GRUPOS */

function renderTabs() {
  $("#groupTabs").innerHTML = groups
    .map(
      (group) => `
    <button
      class="tab ${group.id === activeGroupId ? "active" : ""}"
      role="tab"
      aria-selected="${group.id === activeGroupId}"
      data-group="${esc(group.id)}"
    >
      ${esc(group.name)}
    </button>
  `,
    )
    .join("");

  $("#groupTabs")
    .querySelectorAll("[data-group]")
    .forEach((button) => {
      button.addEventListener("click", () => {
        activeGroupId = button.dataset.group;
        render();
      });
    });
}


function teamFlag(name) {
  const normalized = String(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  const flags = {
    "colombia": "colombia.png",
    "estados unidos": "estados-unidos.png",
    "brasil": "brasil.png",
    "paraguay": "paraguay.png",
    "argentina": "argentina.webp",
    "mexico": "mexico.png",
    "peru": "peru.png",
    "canada": "canada.png"
  };

  const file = flags[normalized];

  if (!file) {
    return "";
  }

  return `
    <img
      class="team-flag"
      src="/assets/flags/${file}"
      alt="Bandera de ${esc(name)}"
      loading="lazy"
      onerror="this.style.display='none'"
    >
  `;
}


/* TABLA DE POSICIONES */

function renderStandings() {
  const group = currentGroup();

  if (!group) {
    $("#groupTitle").textContent = "Sin grupos";

    $("#standingsBody").innerHTML =
      '<tr><td colspan="10">El administrador aún no ha creado grupos.</td></tr>';

    $("#stats").innerHTML = "";
    return;
  }

  $("#groupTitle").textContent = group.name;

  $("#groupSubtitle").textContent =
    "Clasificación actual · Actualizada automáticamente";

  const teams = group.teams || [];

  const groupMatches = matches.filter(
    (match) =>
      (match.homeGroupId || match.groupId) === group.id ||
      (match.awayGroupId || match.groupId) === group.id
  );

  const totalGoals = groupMatches.reduce(
    (sum, match) =>
      sum + Number(match.homeGoals) + Number(match.awayGoals),
    0
  );

  // Estadísticas del grupo
  $("#stats").innerHTML = `
    <div class="stat">
      <strong>${teams.length}</strong>
      <span>Equipos</span>
    </div>

    <div class="stat">
      <strong>${groupMatches.length}</strong>
      <span>Partidos</span>
    </div>

    <div class="stat">
      <strong>${totalGoals}</strong>
      <span>Goles</span>
    </div>
  `;

  // Tabla de posiciones
  $("#standingsBody").innerHTML = teams.length
    ? teams.map((team, index) => {
        const flagHTML = teamFlag(team.name);

        return `
          <tr class="${index < 2 ? "qualifying" : ""}">

            <td>${index + 1}</td>

            <td class="team-cell">
              ${flagHTML}
              <span class="team-name">${esc(team.name)}</span>
            </td>

            <td>${team.pj}</td>
            <td>${team.pg}</td>
            <td>${team.pe}</td>
            <td>${team.pp}</td>
            <td>${team.gf}</td>
            <td>${team.gc}</td>

            <td>
              ${team.dg > 0 ? "+" : ""}${team.dg}
            </td>

            <td class="points">${team.pts}</td>

          </tr>
        `;
      }).join("")
    : '<tr><td colspan="10">Agrega equipos desde el panel administrativo.</td></tr>';
}

/* SELECTORES DE GRUPOS Y EQUIPOS */

function fillTeamSelect(selectId, groupSelectId) {
  const group = groups.find((item) => item.id === $(groupSelectId).value);

  const teams = group?.teams || [];
  const select = $(selectId);
  const previousValue = select.value;

  select.innerHTML = teams
    .map(
      (team) => `
    <option value="${esc(team.id)}">${esc(team.name)}</option>
  `,
    )
    .join("");

  if (teams.some((team) => team.id === previousValue)) {
    select.value = previousValue;
  }
}

function renderSelects() {
  const groupOptions = groups
    .map(
      (group) => `
    <option value="${esc(group.id)}">${esc(group.name)}</option>
  `,
    )
    .join("");

  $("#homeGroup").innerHTML = groupOptions;
  $("#awayGroup").innerHTML = groupOptions;

  if (activeGroupId) {
    $("#homeGroup").value = activeGroupId;
  }

  if (groups.length > 1) {
    const otherGroup = groups.find((group) => group.id !== activeGroupId);

    $("#awayGroup").value = otherGroup.id;
  }

  fillTeamSelect("#homeTeam", "#homeGroup");
  fillTeamSelect("#awayTeam", "#awayGroup");

  if (
    $("#homeGroup").value === $("#awayGroup").value &&
    $("#awayTeam").options.length > 1
  ) {
    $("#awayTeam").selectedIndex = 1;
  }

  $("#resultForm button[type=submit]").disabled =
    groups.length === 0 ||
    !$("#homeTeam").options.length ||
    !$("#awayTeam").options.length;

  renderTeamEditor();
}

function renderTeamEditor() {
  const group = currentGroup();

  $("#teamEditor").innerHTML =
    (group?.teams || [])
      .map(
        (team) => `
    <div class="team-edit-row">
      <span>${esc(team.name)}</span>
      <button type="button" data-edit-team="${esc(team.id)}">
        Editar nombre
      </button>
      <button type="button" data-delete-team="${esc(team.id)}">
        Eliminar
      </button>
    </div>
  `,
      )
      .join("") || '<p class="muted">Todavía no hay equipos en este grupo.</p>';

  $("#teamEditor")
    .querySelectorAll("[data-edit-team]")
    .forEach((button) => {
      button.addEventListener("click", editTeam);
    });

  $("#teamEditor")
    .querySelectorAll("[data-delete-team]")
    .forEach((button) => {
      button.addEventListener("click", deleteTeam);
    });
}

$("#homeGroup").addEventListener("change", () => {
  fillTeamSelect("#homeTeam", "#homeGroup");
});

$("#awayGroup").addEventListener("change", () => {
  fillTeamSelect("#awayTeam", "#awayGroup");
});

/* HISTORIAL DE PARTIDOS */

function renderMatches() {
  const group = currentGroup();

  if (!group) {
    $("#matchesList").innerHTML =
      '<div class="empty-state">No hay grupos.</div>';
    return;
  }

  const list = matches.filter(
    (match) =>
      (match.homeGroupId || match.groupId) === group.id ||
      (match.awayGroupId || match.groupId) === group.id,
  );

  if (!list.length) {
    $("#matchesList").innerHTML =
      '<div class="empty-state">Aún no hay partidos registrados que involucren este grupo.</div>';
    return;
  }

  const teamName = (groupId, teamId) =>
    groups
      .find((group) => group.id === groupId)
      ?.teams.find((team) => team.id === teamId)?.name || "Equipo";

  const groupName = (groupId) =>
    groups.find((group) => group.id === groupId)?.name || "Grupo";

  $("#matchesList").innerHTML = list
    .map((match) => {
      const homeGroupId = match.homeGroupId || match.groupId;
      const awayGroupId = match.awayGroupId || match.groupId;

      const homeName = teamName(homeGroupId, match.homeTeamId);
      const awayName = teamName(awayGroupId, match.awayTeamId);

      return `
      <div class="match-row">
        <div class="match-team">
          ${esc(homeName)}
          <div class="match-meta">${esc(groupName(homeGroupId))}</div>
        </div>

        <div>
          <div class="score">
            ${match.homeGoals} - ${match.awayGoals}
          </div>
          <div class="match-meta">
            ${esc(match.date || "")}
            ${match.round ? " · " + esc(match.round) : ""}
          </div>
        </div>

        <div class="match-team">
          ${esc(awayName)}
          <div class="match-meta">${esc(groupName(awayGroupId))}</div>
        </div>

        ${
          token
            ? `
          <button class="match-delete" data-delete-match="${esc(match.id)}">
            Eliminar partido
          </button>
        `
            : ""
        }
      </div>
    `;
    })
    .join("");

  $("#matchesList")
    .querySelectorAll("[data-delete-match]")
    .forEach((button) => {
      button.addEventListener("click", async () => {
        if (!confirm("¿Eliminar este resultado? La tabla se recalculará."))
          return;

        try {
          await api(`/matches/${button.dataset.deleteMatch}`, {
            method: "DELETE",
          });

          await loadAll();
          toast("Resultado eliminado.");
        } catch (error) {
          toast(error.message);
        }
      });
    });
}

/* INTERFAZ ADMINISTRADOR */

function updateAdminUI() {
  $("#adminPanel").classList.toggle("hidden", !token);

  $("#adminOpen").textContent = token
    ? "Administrador activo"
    : "Acceso administrador";

  $("#exportBtn").classList.toggle("hidden", !token);
  $("#clearGroupBtn").classList.toggle("hidden", !token);

  renderMatches();
}

function render() {
  renderTabs();
  renderStandings();

  if (token) {
    renderSelects();
  }

  renderMatches();
  updateAdminUI();
}

/* EDITAR EQUIPOS */

async function editTeam(event) {
  const group = currentGroup();
  const id = event.currentTarget.dataset.editTeam;

  const team = group.teams.find((item) => item.id === id);

  const name = prompt("Nuevo nombre del equipo:", team?.name || "");

  if (!name?.trim()) return;

  try {
    await api(`/groups/${group.id}/teams/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: name.trim() }),
    });

    await loadAll();
    toast("Equipo actualizado.");
  } catch (error) {
    toast(error.message);
  }
}

async function deleteTeam(event) {
  const group = currentGroup();
  const id = event.currentTarget.dataset.deleteTeam;

  if (
    !confirm("¿Eliminar este equipo? Solo se permite si no tiene partidos.")
  ) {
    return;
  }

  try {
    await api(`/groups/${group.id}/teams/${id}`, {
      method: "DELETE",
    });

    await loadAll();
    toast("Equipo eliminado.");
  } catch (error) {
    toast(error.message);
  }
}

/* INICIO DE SESIÓN */

$("#adminOpen").addEventListener("click", () => {
  if (token) {
    $("#adminPanel").scrollIntoView({ behavior: "smooth" });
    return;
  }

  $("#loginModal").classList.remove("hidden");
  $("#loginError").textContent = "";
});

document.querySelectorAll("[data-close-modal]").forEach((element) => {
  element.addEventListener("click", () => {
    $("#loginModal").classList.add("hidden");
  });
});

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  $("#loginError").textContent = "";

  try {
    const data = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: $("#username").value.trim(),
        password: $("#password").value,
      }),
    });

    token = data.token;

    sessionStorage.setItem("mundialito_admin_token", token);

    $("#password").value = "";
    $("#loginModal").classList.add("hidden");

    render();
    toast("Sesión iniciada.");

    $("#adminPanel").scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    $("#loginError").textContent = error.message;
  }
});

$("#logoutBtn").addEventListener("click", () => {
  token = "";

  sessionStorage.removeItem("mundialito_admin_token");

  render();
  toast("Sesión cerrada.");
});

/* REGISTRAR RESULTADO */

$("#resultForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const homeTeamId = $("#homeTeam").value;
  const awayTeamId = $("#awayTeam").value;

  const homeGroupId = $("#homeGroup").value;
  const awayGroupId = $("#awayGroup").value;

  if (!homeTeamId || !awayTeamId) {
    return toast("Selecciona los dos equipos.");
  }

  if (homeGroupId === awayGroupId && homeTeamId === awayTeamId) {
    return toast("Un equipo no puede jugar contra sí mismo.");
  }

  const data = {
    homeGroupId,
    awayGroupId,
    homeTeamId,
    awayTeamId,
    homeGoals: Number($("#homeGoals").value),
    awayGoals: Number($("#awayGoals").value),
    date: $("#matchDate").value,
    round: $("#matchRound").value.trim(),
  };

  try {
    await api("/matches", {
      method: "POST",
      body: JSON.stringify(data),
    });

    $("#homeGoals").value = "0";
    $("#awayGoals").value = "0";
    $("#matchRound").value = "";

    await loadAll();

    toast("Resultado guardado. Ambas tablas actualizadas.");
  } catch (error) {
    toast(error.message);
  }
});

/* AGREGAR EQUIPOS */

$("#teamForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!activeGroupId) {
    return toast("Primero crea un grupo.");
  }

  try {
    await api(`/groups/${activeGroupId}/teams`, {
      method: "POST",
      body: JSON.stringify({
        name: $("#newTeamName").value.trim(),
      }),
    });

    $("#newTeamName").value = "";

    await loadAll();
    toast("Equipo agregado.");
  } catch (error) {
    toast(error.message);
  }
});

/* CREAR GRUPOS */

$("#groupForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    const group = await api("/groups", {
      method: "POST",
      body: JSON.stringify({
        name: $("#newGroupName").value.trim(),
      }),
    });

    $("#newGroupName").value = "";
    activeGroupId = group.id;

    await loadAll();
    toast("Grupo creado.");
  } catch (error) {
    toast(error.message);
  }
});

/* ELIMINAR RESULTADOS DEL GRUPO */

$("#clearGroupBtn").addEventListener("click", async () => {
  const group = currentGroup();

  if (
    !group ||
    !confirm(
      `¿Borrar todos los resultados de ${group.name}? Esta acción no se puede deshacer.`,
    )
  ) {
    return;
  }

  try {
    await api(`/groups/${group.id}/matches`, {
      method: "DELETE",
    });

    await loadAll();
    toast("Resultados eliminados.");
  } catch (error) {
    toast(error.message);
  }
});

/* EXPORTAR RESULTADOS */

$("#exportBtn").addEventListener("click", async () => {
  try {
    const response = await fetch(`${API}/export.csv`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      throw new Error("No se pudo exportar.");
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = "mundialito-resultados.csv";
    link.click();

    URL.revokeObjectURL(url);
  } catch (error) {
    toast(error.message);
  }
});

/* INICIALIZACIÓN */

$("#matchDate").value = new Date().toISOString().slice(0, 10);

loadAll().catch((error) => {
  console.error(error);

  $("#standingsBody").innerHTML =
    '<tr><td colspan="10">No se pudo conectar con el servidor Node.js.</td></tr>';

  toast(error.message);
});
