let drivers;
let circuitMaps;
let calendar;
let gpDisplayName;
let teamColors;
let nationalityNamesPt;
let constructorNameMap;
let guideTerms;
let tireCompounds;
let tireWetCompounds;
let tireTips;
let sectorColors;
let penalties;
let fallbackDrivers;

const DRIVER_STANDINGS_API = "https://api.jolpi.ca/ergast/f1/current/driverstandings.json";
// Filtra resultados de posição 1 (vencedores) de todas as corridas da
// temporada atual — usado para preencher o "focus" do calendário sozinho.
const RACE_WINNERS_API = "https://api.jolpi.ca/ergast/f1/current/results/1.json";
const RACE_SCHEDULE_API = `https://api.jolpi.ca/ergast/f1/${new Date().getFullYear()}.json`;
const BRAZIL_TIME_ZONE = "America/Sao_Paulo";

let driverDataStatus = {
  label: "Dados locais",
  detail: "Usando dados salvos no projeto.",
  season: "2026",
};

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeConstructorName(name) {
  return constructorNameMap[name] || name || "Equipe";
}

function findLocalDriverProfile(apiDriver) {
  const apiFullName = normalizeText(`${apiDriver.givenName || ""} ${apiDriver.familyName || ""}`);
  const apiFamilyName = normalizeText(apiDriver.familyName);

  return fallbackDrivers.find((driver) => {
    const localName = normalizeText(driver.name);
    return localName === apiFullName || (apiFamilyName && localName.includes(apiFamilyName));
  });
}

function mapApiStandingToDriver(standing) {
  const apiDriver = standing.Driver || {};
  const apiConstructor = standing.Constructors?.[0] || {};
  const localProfile = findLocalDriverProfile(apiDriver);
  const apiFullName = `${apiDriver.givenName || ""} ${apiDriver.familyName || ""}`.trim();
  const team = normalizeConstructorName(apiConstructor.name || localProfile?.team);

  return {
    name: localProfile?.name || apiFullName || "Piloto",
    number: Number(apiDriver.permanentNumber) || localProfile?.number || 0,
    team,
    country: nationalityNamesPt[apiDriver.nationality] || localProfile?.country || apiDriver.nationality || "",
    points: Number(standing.points) || 0,
    wins: Number(standing.wins) || 0,
    podiums: localProfile?.podiums || 0,
    style:
      localProfile?.style ||
      `Piloto da ${team} na temporada atual. O perfil editorial pode ser completado no array local de pilotos.`,
  };
}

// Resolve tokens "{gap:Nome do Rival}" dentro de um texto "style", trocando
// pelo número de pontos de diferença ATUAL entre o piloto e o rival citado.
// Assim o texto editorial (ex.: "com {gap:Lewis Hamilton} pontos de
// vantagem sobre Hamilton") nunca fica desatualizado, mesmo quando a API
// muda a pontuação de ambos — sem precisar editar o número na mão.
function resolveStyleText(driver, allDrivers) {
  if (!driver.style) return "";

  return driver.style.replace(/\{gap:([^}]+)\}/g, (match, rivalName) => {
    const rival = allDrivers.find((d) => d.name === rivalName.trim());
    return rival ? Math.abs(driver.points - rival.points) : match;
  });
}

async function fetchDriverStandings() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(DRIVER_STANDINGS_API, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`API respondeu com status ${response.status}`);
    }

    const data = await response.json();
    const standingsList = data?.MRData?.StandingsTable?.StandingsLists?.[0];
    const apiStandings = standingsList?.DriverStandings;

    if (!Array.isArray(apiStandings) || apiStandings.length === 0) {
      throw new Error("API não retornou classificação de pilotos.");
    }

    const liveDrivers = apiStandings.map(mapApiStandingToDriver);
    const liveDriverNames = new Set(liveDrivers.map((driver) => normalizeText(driver.name)));
    const missingFallbackDrivers = fallbackDrivers.filter(
      (driver) => !liveDriverNames.has(normalizeText(driver.name))
    );
    drivers = [...liveDrivers, ...missingFallbackDrivers].sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
    const season = standingsList.season || data?.MRData?.StandingsTable?.season || "";
    driverDataStatus = {
      label: `Ao vivo ${season}`.trim(),
      detail: `Classificação carregada da Jolpica F1 em ${new Date().toLocaleString("pt-BR")}.`,
      season,
    };
  } catch (error) {
    drivers = fallbackDrivers.map((driver) => ({ ...driver }));
    driverDataStatus = {
      label: "Dados locais",
      detail: `Não foi possível carregar a API. Fallback ativo: ${error.message}`,
      season: calendar[0]?.raceDate?.slice(0, 4) || "—",
    };
    console.warn("F1 Start: usando dados locais de pilotos.", error);
  } finally {
    window.clearTimeout(timeout);
  }
}

// Busca o vencedor de cada corrida já disputada na temporada atual e
// substitui o "focus" da etapa correspondente no array "calendar" (ex.:
// "Antonelli venceu"). Etapas que a API ainda não tem resultado (corridas
// futuras) simplesmente não são tocadas e mantêm o texto local original.
// Se a API falhar, o calendário inteiro segue com os textos manuais atuais.
async function fetchRaceWinners() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(RACE_WINNERS_API, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`API respondeu com status ${response.status}`);
    }

    const data = await response.json();
    const races = data?.MRData?.RaceTable?.Races;

    if (!Array.isArray(races)) {
      throw new Error("API não retornou resultados de corrida.");
    }

    races.forEach((race) => {
      const round = Number(race.round);
      const winnerDriver = race.Results?.[0]?.Driver;
      const calendarItem = calendar.find((item) => item.round === round);
      if (!winnerDriver || !calendarItem) return;

      const localProfile = findLocalDriverProfile(winnerDriver);
      const displayName = localProfile?.name.split(" ").pop() || winnerDriver.familyName;
      calendarItem.focus = `${displayName} venceu`;
    });
  } catch (error) {
    console.warn("F1 Start: não foi possível atualizar vencedores do calendário automaticamente.", error);
  } finally {
    window.clearTimeout(timeout);
  }
}

// Atualiza datas e horários oficiais do calendário. A API informa o horário
// em UTC; a conversão para Brasília acontece somente na hora de exibir.
async function fetchRaceSchedule() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(RACE_SCHEDULE_API, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`API respondeu com status ${response.status}`);
    }

    const data = await response.json();
    const races = data?.MRData?.RaceTable?.Races;

    if (!Array.isArray(races)) {
      throw new Error("API não retornou o calendário de corridas.");
    }

    races.forEach((race) => {
      const calendarItem = calendar.find((item) => item.round === Number(race.round));
      if (!calendarItem) return;

      if (race.date) calendarItem.raceDate = race.date;
      if (race.time) calendarItem.raceTimeUtc = `${race.date}T${race.time}`;
    });
  } catch (error) {
    console.warn("F1 Start: usando calendário local como fallback.", error);
  } finally {
    window.clearTimeout(timeout);
  }
}

// "nextRace" não é mais editado manualmente — ele é montado automaticamente
// mais abaixo a partir da etapa atual encontrada no "calendar" (usando a
// data de hoje). Veja a seção "CÁLCULO AUTOMÁTICO DA ETAPA ATUAL".
let nextRace = {};

// Cores de setor: o retângulo colorido ao lado do tempo de volta na
// transmissão. Compara o tempo do piloto naquele trecho da pista com
// referências da própria sessão — não é sobre a corrida toda, é setor a setor.
function getRaceWeekend(item) {
  const raceDay = new Date(`${item.raceDate}T23:59:59`);
  const friday = new Date(raceDay);
  friday.setDate(friday.getDate() - 2);
  friday.setHours(0, 0, 0, 0);
  return { start: friday, end: raceDay };
}

function computeCalendarStatus(today = new Date()) {
  let currentIndex = -1;

  const withStatus = calendar.map((item, index) => {
    const { start, end } = getRaceWeekend(item);
    let type;
    if (today >= start && today <= end) {
      type = "Atual";
      currentIndex = index;
    } else if (today > end) {
      type = "Concluído";
    } else {
      type = "Próximo";
    }
    return { ...item, type };
  });

  // Se nenhuma etapa está "Atual" no momento (semana sem corrida), a
  // próxima corrida futura é a que vai aparecer em destaque no dashboard.
  if (currentIndex === -1) {
    currentIndex = withStatus.findIndex((item) => item.type === "Próximo");
    if (currentIndex === -1) {
      currentIndex = withStatus.length - 1; // temporada terminou
    }
  }

  return { withStatus, currentIndex };
}

// Nome completo de exibição do GP por país — mapeamento explícito porque o
// artigo em português varia ("da Áustria", "do Canadá", "de Mônaco"...).
// Esses três ficam vazios até "refreshCalendarDerivedData()" ser chamada
// (dentro de boot(), depois que fetchRaceWinners() já rodou) — assim o
// status de cada etapa e o "focus" exibido já nascem com o vencedor real
// vindo da API, em vez do texto local desatualizado.
let calendarWithStatus = [];
let currentCalendarEntry = {};

// Formata "2026-06-28" como "26-28 jun" (sexta a domingo do fim de semana).
const monthNamesPt = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
function formatWeekendRange(item) {
  const { start, end } = getRaceWeekend(item);
  const month = monthNamesPt[end.getMonth()];
  return `${start.getDate()}-${end.getDate()} ${month}`;
}

function formatApiRaceTime(dateTime) {
  if (!dateTime) return null;

  const date = new Date(dateTime);
  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: BRAZIL_TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

  return `${values.day} ${(values.month || "").replace(".", "")} ${values.hour}:${values.minute} BRT`;
}

// Monta os três (ou quatro, se sprint) horários de sessão do fim de semana.
// Os horários são textos fixos em Brasília para não depender do fuso do
// computador que está abrindo a página.
function buildSessions(item) {
  const { start, end } = getRaceWeekend(item);
  const saturday = new Date(start);
  saturday.setDate(saturday.getDate() + 1);
  const fmt = (d) => `${d.getDate()} ${monthNamesPt[d.getMonth()]}`;
  const t = item.sessionTimes || {};
  const brt = (time) => `${time} BRT`;
  const raceTime = formatApiRaceTime(item.raceTimeUtc) || `${fmt(end)} ${brt(t.race || "13:00")}`;

  if (item.sprint) {
    return [
      ["Sprint Qualifying", `${fmt(start)} ${brt(t.sprintQualifying || "11:30")}`],
      ["Sprint", `${fmt(saturday)} ${brt(t.sprint || "11:00")}`],
      ["Classificação", `${fmt(saturday)} ${brt(t.qualifying || "15:00")}`],
      ["Corrida", raceTime],
    ];
  }
  return [
    ["Treino livre 1", `${fmt(start)} ${brt(t.practice1 || "11:30")}`],
    ["Classificação", `${fmt(saturday)} ${brt(t.qualifying || "14:00")}`],
    ["Corrida", raceTime],
  ];
}

// Recalcula status de cada etapa (Concluído/Atual/Próximo) e remonta o
// objeto nextRace (nome, data, país, voltas, extensão, descrição, sessões).
// Chamada em boot() depois de fetchRaceWinners(), para já usar o "focus"
// atualizado com o vencedor real de cada corrida.
function refreshCalendarDerivedData() {
  const result = computeCalendarStatus();
  calendarWithStatus = result.withStatus;
  currentCalendarEntry = calendarWithStatus[result.currentIndex];

  nextRace = {
    name: gpDisplayName[currentCalendarEntry.race] || `GP ${currentCalendarEntry.race}`,
    date: formatWeekendRange(currentCalendarEntry),
    track: currentCalendarEntry.track,
    country: currentCalendarEntry.race,
    laps: currentCalendarEntry.laps,
    length: currentCalendarEntry.length,
    description: currentCalendarEntry.description,
    highlight: currentCalendarEntry.focus,
    sessions: buildSessions(currentCalendarEntry),
  };
}

let activeTermIndex = 0;

const byId = (id) => document.getElementById(id);

function renderHeroRace() {
  byId("hero-race-name").textContent = nextRace.name;
  byId("hero-race-date").textContent = nextRace.date;
  byId("hero-race-track").textContent = nextRace.track;
}

function renderDashboardRace() {
  byId("race-name").textContent = nextRace.name;
  const highlight = nextRace.highlight ? ` ${nextRace.highlight}.` : "";
  byId("race-description").textContent = `${nextRace.description}${highlight}`;

  const meta = [
    ["Local", nextRace.country],
    ["Voltas", nextRace.laps],
    ["Extensão", nextRace.length],
  ];

  byId("race-meta").innerHTML = meta
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("");

  byId("session-list").innerHTML = nextRace.sessions
    .map(([name, time]) => `<div class="session-item"><strong>${name}</strong><span>${time}</span></div>`)
    .join("");

  byId("circuit-name").textContent = nextRace.track;
  renderTrackMap();
  byId("circuit-stats").innerHTML = [
    ["Voltas", nextRace.laps],
    ["Traçado", nextRace.length],
    ["Destaque", currentCalendarEntry.focus || "—"],
  ]
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("");
}

function renderTrackMap() {
  const img = byId("track-map-img");
  const fallback = byId("track-map-fallback");
  const src = circuitMaps[nextRace.track];

  img.classList.remove("is-loaded");
  fallback.classList.remove("is-hidden");

  if (!src) {
    return;
  }

  img.onload = () => {
    img.classList.add("is-loaded");
    fallback.classList.add("is-hidden");
  };
  img.onerror = () => {
    img.classList.remove("is-loaded");
    fallback.classList.remove("is-hidden");
  };
  img.src = src;
  img.alt = `Traçado do circuito ${nextRace.track}`;
}

function renderTerm() {
  const term = guideTerms[activeTermIndex];
  byId("term-title").textContent = term.title;
  byId("term-description").textContent = term.description;
}

function sortedDrivers() {
  return [...drivers].sort((a, b) => b.points - a.points);
}

function renderDriverDataStatus() {
  const status = byId("driver-data-status");
  const constructorStatus = byId("constructor-data-status");
  if (!status) {
    return;
  }

  status.textContent = driverDataStatus.label;
  status.title = driverDataStatus.detail;
  if (constructorStatus) {
    constructorStatus.textContent = driverDataStatus.season;
  }
}

function renderStandings() {
  byId("drivers-standings").innerHTML = sortedDrivers()
    .map(
      (driver, index) => `
        <tr>
          <td>${index + 1}</td>
          <td>${driver.name}</td>
          <td><span class="team-chip" style="--team-color:${teamColors[driver.team]}">${driver.team}</span></td>
          <td>${driver.points}</td>
        </tr>
      `
    )
    .join("");
}

function renderConstructors() {
  const totals = drivers.reduce((acc, driver) => {
    acc[driver.team] = (acc[driver.team] || 0) + driver.points;
    return acc;
  }, {});

  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const max = entries[0][1];

  byId("constructor-list").innerHTML = entries
    .map(([team, points]) => {
      const percent = Math.round((points / max) * 100);
      return `
        <div class="constructor-row" style="--team-color:${teamColors[team] || "#f5222d"}">
          <div>
            <strong>${team}</strong>
            <div class="progress"><span style="--value:${percent}%"></span></div>
          </div>
          <b>${points}</b>
        </div>
      `;
    })
    .join("");
}

function renderGuide(searchTerm = "") {
  const normalizedSearch = normalizeText(searchTerm);
  const visibleTerms = guideTerms.filter((term) => {
    if (!normalizedSearch) return true;
    return normalizeText(`${term.title} ${term.description}`).includes(normalizedSearch);
  });

  byId("guide-grid").innerHTML = visibleTerms
    .map(
      (term) => `
        <article class="guide-card" style="--accent:${term.accent}">
          <div class="guide-icon"><i data-lucide="${term.icon}"></i></div>
          <h3>${term.title}</h3>
          <p>${term.description}</p>
          ${term.link ? `<a class="guide-card-link" href="${term.link}">Ver guia completo</a>` : ""}
        </article>
      `
    )
    .join("");

  const status = byId("glossary-search-status");
  if (status) {
    status.textContent = visibleTerms.length
      ? `${visibleTerms.length} ${visibleTerms.length === 1 ? "termo encontrado" : "termos encontrados"}.`
      : "Nenhum termo encontrado. Tente outra palavra.";
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function wireGlossarySearch() {
  const input = byId("glossary-search-input");
  if (!input) return;

  input.addEventListener("input", () => {
    renderGuide(input.value);
  });
}

function wireMobileNavigation() {
  const toggle = byId("mobile-nav-toggle");
  const navigation = byId("main-navigation");
  if (!toggle || !navigation) return;

  const closeNavigation = () => {
    navigation.classList.remove("is-open");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Abrir navegação");
  };

  toggle.addEventListener("click", () => {
    const isOpen = navigation.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(isOpen));
    toggle.setAttribute("aria-label", isOpen ? "Fechar navegação" : "Abrir navegação");
  });

  navigation.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", closeNavigation);
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth > 640) closeNavigation();
  });
}

// Efeito sonoro ao passar o mouse sobre o pneu.
// Coloque o arquivo de áudio em assets/sounds/tire-sound.mp3
// (ou troque o caminho abaixo pelo nome real do seu arquivo).
const tireSound = new Audio("assets/sounds/u_dn8ylcpe3v-f1_radio_sound-293747.mp3");
tireSound.volume = 0.4; // ajuste entre 0.0 e 1.0 conforme o volume do arquivo

function playTireScreech() {
  // Reinicia do começo, assim funciona mesmo se o usuário passar
  // o mouse várias vezes seguidas antes do som anterior terminar.
  tireSound.currentTime = 0;
  tireSound.play().catch(() => {
    // Ignora erro silenciosamente — ocorre se o navegador ainda não
    // liberou autoplay (antes de qualquer interação do usuário) ou
    // se o arquivo de áudio não foi encontrado no caminho informado.
  });
}

// Liga o efeito sonoro em todo elemento ".tire-visual" da página
// (compostos secos e de chuva, já que ambos usam a mesma marcação).
function wireTireSounds() {
  document.querySelectorAll(".tire-visual").forEach((tire) => {
    tire.addEventListener("mouseenter", playTireScreech);
  });
}

function tireVisual(compound) {
  return `
    <div class="tire-visual" style="--tire-color:${compound.color}" aria-hidden="true">
      <div class="tire-sidewall"></div>
      <div class="tire-tread"></div>
      <span class="tire-brand">P Zero</span>
    </div>
  `;
}

function renderTires() {
  byId("tires-intro-copy").textContent =
    "A Pirelli leva três compostos secos para cada GP — escolhidos da escala C1 (mais duro) a C5 (mais macio), conforme o circuito. Na TV, a faixa colorida na lateral identifica qual está em uso.";

  byId("tires-facts").innerHTML = [
    "Branco, amarelo e vermelho são os três slicks do fim de semana.",
    "Composto mais macio = mais aderência, menos durabilidade.",
    "Equipes montam estratégia com base no desgaste e no tráfego.",
  ]
    .map((fact) => `<li>${fact}</li>`)
    .join("");

  byId("tire-compound-grid").innerHTML = tireCompounds
    .map(
      (compound) => `
        <article class="tire-card" style="--tire-color:${compound.color}">
          ${tireVisual(compound)}
          <div class="tire-card-body">
            <div class="tire-card-head">
              <h3>${compound.label}</h3>
              <span class="tire-tag">${compound.tag}</span>
            </div>
            <p class="tire-name-en">${compound.name}</p>
            <dl class="tire-meta">
              <div><dt>Ritmo</dt><dd>${compound.pace}</dd></div>
              <div><dt>Vida útil</dt><dd>${compound.life}</dd></div>
            </dl>
            <p>${compound.description}</p>
          </div>
        </article>
      `
    )
    .join("");

  byId("tire-wet-grid").innerHTML = tireWetCompounds
    .map(
      (compound) => `
        <article class="tire-wet-card" style="--tire-color:${compound.color}">
          ${tireVisual(compound)}
          <div>
            <div class="tire-card-head">
              <h4>${compound.label}</h4>
              <span class="tire-tag">${compound.tag}</span>
            </div>
            <p class="tire-name-en">${compound.name}</p>
            <p>${compound.description}</p>
          </div>
        </article>
      `
    )
    .join("");

  byId("tire-tips-grid").innerHTML = tireTips
    .map(
      (tip) => `
        <article class="tire-tip-card">
          <div class="tire-tip-icon"><i data-lucide="${tip.icon}"></i></div>
          <h4>${tip.title}</h4>
          <p>${tip.description}</p>
        </article>
      `
    )
    .join("");

  wireTireSounds();
}

function renderSectors() {
  // Mini "cronômetro" ilustrativo: mostra como as três caixinhas de setor
  // aparecem lado a lado na tela da transmissão, cada uma com uma cor.
  byId("sector-timing-demo").innerHTML = sectorColors
    .map(
      (sector, index) => `
        <div class="sector-box" style="--sector-color:${sector.color}">
          <span>S${index + 1}</span>
        </div>
      `
    )
    .join("");

  byId("sector-color-grid").innerHTML = sectorColors
    .map(
      (sector) => `
        <article class="sector-card" style="--sector-color:${sector.color}">
          <div class="sector-swatch"></div>
          <div class="sector-card-body">
            <div class="sector-card-head">
              <h4>${sector.name}</h4>
              <span class="sector-tag">${sector.label}</span>
            </div>
            <p>${sector.description}</p>
          </div>
        </article>
      `
    )
    .join("");
}

function renderPenalties() {
  byId("penalty-grid").innerHTML = penalties
    .map((penalty) => {
      // Termômetro de gravidade: 4 barrinhas, preenchidas até o "level"
      // da penalidade (1 = mais leve, 4 = mais grave/acumulativa).
      const bars = [1, 2, 3, 4]
        .map(
          (step) =>
            `<span class="${step <= penalty.level ? "is-filled" : ""}"></span>`
        )
        .join("");

      return `
        <article class="penalty-card" style="--penalty-color:${penalty.color}">
          <div class="penalty-card-icon">
            <i data-lucide="${penalty.icon}"></i>
          </div>
          <div class="penalty-card-body">
            <div class="penalty-card-head">
              <h4>${penalty.name}</h4>
              <span class="penalty-tag">${penalty.severity}</span>
            </div>
            <p>${penalty.description}</p>
            <div class="penalty-meter" aria-hidden="true">${bars}</div>
          </div>
        </article>
      `;
    })
    .join("");

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function renderDrivers() {
  const sorted = sortedDrivers();
  const spotlight = drivers.find((driver) => normalizeText(driver.name) === "kimi antonelli") || sorted[0];
  const rest = sorted.filter((driver) => driver !== spotlight);
  byId("spotlight-name").textContent = spotlight.name;
  byId("spotlight-copy").textContent = resolveStyleText(spotlight, drivers);
  byId("spotlight-stats").innerHTML = [
    ["Equipe", spotlight.team],
    ["Títulos mundiais", "1"],
    ["Temporada", "2026"],
  ]
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("");

  byId("driver-grid").innerHTML = rest
    .slice(0, 6)
    .map(
      (driver) => `
        <article class="driver-card" style="--team-color:${teamColors[driver.team] || "#f5222d"}">
          <div class="driver-number">${driver.number}</div>
          <h3>${driver.name}</h3>
          <p>${driver.team} · ${driver.country}</p>
          <div class="driver-card-footer">
            <span>${driver.points} pts</span>
            <span>${driver.podiums} pódios</span>
          </div>
        </article>
      `
    )
    .join("");
}

// Rótulo extra do card (Sprint, Estreia, Rua, Noite, Final) — null quando
// a etapa não tem nenhuma característica especial.
function calendarSpecialLabel(item) {
  if (item.sprint) return "Sprint";
  if (item.debut) return "Estreia";
  if (item.street) return "Rua";
  if (item.night) return "Noite";
  if (item.final) return "Final";
  return null;
}

function renderCalendar() {
  byId("calendar-list").innerHTML = calendarWithStatus
    .map((item) => {
      const special = calendarSpecialLabel(item);
      const raceDate = new Date(`${item.raceDate}T12:00:00`);
      const dateDay = new Intl.DateTimeFormat("pt-BR", { day: "2-digit" }).format(raceDate);
      const dateMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" })
        .format(raceDate)
        .replace(".", "");
      const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "long" }).format(raceDate);
      const shortWeekday = new Intl.DateTimeFormat("pt-BR", { weekday: "short" })
        .format(raceDate)
        .replace(".", "");
      const dateYear = new Intl.DateTimeFormat("pt-BR", { year: "numeric" }).format(raceDate);
      return `
        <article
          class="calendar-card${item.type === "Atual" ? " is-current" : ""}"
          role="button"
          tabindex="0"
          data-track="${item.track}"
          aria-haspopup="dialog"
          aria-label="Ver mapa do circuito de ${item.track}"
        >
          <div class="calendar-card-heading">
            <span class="round-badge"><span>Etapa</span>${String(item.round).padStart(2, "0")}</span>
            <span class="calendar-status">${item.type}</span>
          </div>
          <div class="calendar-card-main">
            <div class="calendar-date" aria-label="${weekday}, ${dateDay} de ${dateMonth} de ${dateYear}">
              <span class="calendar-weekday">${shortWeekday}</span>
              <strong>${dateDay}</strong>
              <span>${dateMonth} · ${dateYear}</span>
            </div>
            <div class="calendar-race-info">
              <h3>${item.race}</h3>
              <p>${item.track}</p>
            </div>
          </div>
          <div class="calendar-meta">
            ${special ? `<span>${special}</span>` : ""}
            <span>${item.focus}</span>
          </div>
          <span class="calendar-card-zoom-hint">
            <i data-lucide="maximize-2"></i>
            Ver mapa
          </span>
        </article>
      `;
    })
    .join("");

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// Modal do mapa do circuito: usa a mesma técnica FLIP das outras animações
// do site — mede o tamanho/posição do card pequeno e anima a partir dali,
// em vez de um modal genérico que só aparece "do nada" no centro da tela.
//
// "circuit" aceita qualquer objeto com { track, laps, length, localLabel },
// e "trigger" é o elemento clicado (de onde a animação "nasce") — assim a
// mesma função serve tanto para o card fixo do dashboard quanto para
// qualquer card de etapa no calendário.
// Guarda o elemento que abriu o modal por último, para devolver o foco
// a ele ao fechar (pode ser o card fixo do dashboard ou um card do calendário).
let trackModalTrigger = null;

function openTrackModal(circuit, trigger) {
  trackModalTrigger = trigger;
  const overlay = byId("track-modal-overlay");
  const modal = byId("track-modal");

  // Preenche o conteúdo do modal com os dados do circuito clicado.
  byId("track-modal-title").textContent = circuit.track || "Circuito";

  const modalImg = byId("track-modal-img");
  const src = circuitMaps[circuit.track];
  modalImg.classList.remove("is-loaded");
  if (src) {
    modalImg.onload = () => modalImg.classList.add("is-loaded");
    modalImg.src = src;
    modalImg.alt = `Traçado do circuito ${circuit.track}`;
  }

  byId("track-modal-stats").innerHTML = [
    ["Voltas", circuit.laps],
    ["Traçado", circuit.length],
    ["Local", circuit.localLabel],
  ]
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${value || "—"}</dd></div>`)
    .join("");

  // First: posição/tamanho do elemento clicado, de onde a animação "nasce".
  const startRect = trigger.getBoundingClientRect();

  overlay.hidden = false;
  document.body.style.overflow = "hidden";

  // Last: posição/tamanho que o modal vai ocupar quando totalmente aberto.
  // Lemos no próximo frame porque o navegador precisa primeiro calcular o
  // layout do modal agora visível (senão o rect viria zerado).
  requestAnimationFrame(() => {
    const endRect = modal.getBoundingClientRect();

    const scaleX = startRect.width / endRect.width;
    const scaleY = startRect.height / endRect.height;
    const originX = startRect.left + startRect.width / 2 - (endRect.left + endRect.width / 2);
    const originY = startRect.top + startRect.height / 2 - (endRect.top + endRect.height / 2);

    // Invert: encaixa o modal visualmente no exato lugar/tamanho do card.
    modal.style.transition = "none";
    modal.style.transform = `translate(${originX}px, ${originY}px) scale(${scaleX}, ${scaleY})`;
    modal.style.opacity = "0";

    requestAnimationFrame(() => {
      overlay.classList.add("is-visible");

      // Play: solta a transição e volta ao tamanho real — o modal "cresce"
      // a partir do card até ocupar seu lugar definitivo na tela.
      modal.style.transition = "transform 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.28s ease";
      modal.style.transform = "translate(0, 0) scale(1, 1)";
      modal.style.opacity = "1";
    });
  });

  byId("track-modal-close").focus();
}

function closeTrackModal() {
  const overlay = byId("track-modal-overlay");
  const modal = byId("track-modal");

  overlay.classList.remove("is-visible");
  document.body.style.overflow = "";

  // Espera a transição de saída (definida no CSS) terminar antes de
  // esconder de fato, senão o fade/scale de fechamento não seria visível.
  const onTransitionEnd = () => {
    overlay.hidden = true;
    modal.style.transition = "";
    modal.style.transform = "";
    modal.style.opacity = "";
    overlay.removeEventListener("transitionend", onTransitionEnd);
  };
  overlay.addEventListener("transitionend", onTransitionEnd);

  if (trackModalTrigger) {
    trackModalTrigger.focus();
  }
}

function wireTrackModal() {
  byId("track-map").addEventListener("click", (event) => {
    openTrackModal(nextRace, event.currentTarget);
  });
  byId("track-modal-close").addEventListener("click", closeTrackModal);

  byId("track-modal-overlay").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) {
      closeTrackModal();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !byId("track-modal-overlay").hidden) {
      closeTrackModal();
    }
  });

  // Delegação de evento no container: como os 22 cards do calendário são
  // recriados via innerHTML, ligar o listener no pai (que nunca é recriado)
  // evita ter que reanexar o evento card por card a cada renderização.
  const calendarList = byId("calendar-list");

  const openFromCalendarCard = (card) => {
    const item = calendarWithStatus.find((entry) => entry.track === card.dataset.track);
    if (!item) return;
    openTrackModal(
      { track: item.track, laps: item.laps, length: item.length, localLabel: item.race },
      card
    );
  };

  calendarList.addEventListener("click", (event) => {
    const card = event.target.closest(".calendar-card");
    if (card) {
      openFromCalendarCard(card);
    }
  });

  calendarList.addEventListener("keydown", (event) => {
    const card = event.target.closest(".calendar-card");
    if (!card) return;
    // Enter e Espaço replicam o comportamento nativo de um <button>,
    // já que o card é um <article> com role="button" customizado.
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFromCalendarCard(card);
    }
  });
}

function wireEvents() {
  byId("next-term").addEventListener("click", () => {
    activeTermIndex = (activeTermIndex + 1) % guideTerms.length;
    renderTerm();
  });

  wireTrackModal();
}


async function boot() {
  try {
    const response = await fetch("./dados/db.json");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ao carregar dados/db.json.`);
    }

    const dados = await response.json();
    ({
      drivers,
      circuitMaps,
      calendar,
      gpDisplayName,
      teamColors,
      nationalityNamesPt,
      constructorNameMap,
      guideTerms,
      tireCompounds,
      tireWetCompounds,
      tireTips,
      sectorColors,
      penalties,
    } = dados);

    fallbackDrivers = drivers.map((driver) => ({ ...driver }));
  } catch (error) {
    const status = byId("driver-data-status");
    if (status) {
      status.textContent = "Erro ao carregar dados locais";
      status.title = "Confira o arquivo dados/db.json e abra o site pelo servidor local.";
    }
    console.error("F1 Start: falha ao carregar dados/db.json.", error);
    return;
  }

  await Promise.all([fetchDriverStandings(), fetchRaceWinners(), fetchRaceSchedule()]);
  refreshCalendarDerivedData();

  renderHeroRace();
  renderDashboardRace();
  renderTerm();
  renderStandings();
  renderDriverDataStatus();
  renderConstructors();
  renderGuide();
  wireGlossarySearch();
  renderTires();
  renderSectors();
  renderPenalties();
  renderDrivers();
  renderCalendar();
  wireEvents();
  wireMobileNavigation();

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function wirePitCarousel() {
  const carousel = byId("pit-carousel");
  if (!carousel) return;

  const toolbar = carousel.querySelector(".pit-toolbar");
  const viewport = carousel.querySelector(".pit-viewport");
  const tabs = Array.from(toolbar.querySelectorAll('[role="tab"]'));
  const panels = tabs.map((tab) => byId(tab.getAttribute("aria-controls")));
  const position = toolbar.querySelector(".pit-position");
  const accents = ["var(--yellow)", "var(--purple)", "#ff5962"];
  let activeIndex = 0;
  let touchStart = null;

  panels.forEach((panel, index) => {
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tabs[index].id);
    panel.tabIndex = 0;
  });

  function showPanel(index, direction = Math.sign(index - activeIndex)) {
    if (index !== activeIndex && panels[activeIndex].contains(document.activeElement)) {
      tabs[index].focus({ preventScroll: true });
    }

    carousel.style.setProperty("--pit-accent", accents[index]);
    carousel.style.setProperty("--pit-offset", direction * 32 + "px");

    tabs.forEach((tab, tabIndex) => {
      const selected = tabIndex === index;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[tabIndex].hidden = !selected;
    });

    position.textContent = `${index + 1} / ${tabs.length}`;
    activeIndex = index;
  }

  function stepPanel(step) {
    showPanel((activeIndex + step + tabs.length) % tabs.length, step);
  }

  function revealLinkedPanel(hash) {
    const index = panels.findIndex((panel) => "#" + panel.id === hash);
    if (index >= 0) showPanel(index);
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => showPanel(index));

    tab.addEventListener("keydown", (event) => {
      switch (event.key) {
        case "ArrowLeft":
          stepPanel(-1);
          break;
        case "ArrowRight":
          stepPanel(1);
          break;
        case "Home":
          showPanel(0);
          break;
        case "End":
          showPanel(tabs.length - 1);
          break;
        default:
          return;
      }

      event.preventDefault();
      tabs[activeIndex].focus();
    });
  });

  toolbar.querySelectorAll("[data-step]").forEach((button) => {
    button.addEventListener("click", () => stepPanel(Number(button.dataset.step)));
  });

  viewport.addEventListener("touchstart", (event) => {
    touchStart = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });

  viewport.addEventListener("touchcancel", () => {
    touchStart = null;
  });

  viewport.addEventListener("touchend", (event) => {
    if (!touchStart) return;

    const end = Array.from(event.changedTouches).find(
      (touch) => touch.identifier === touchStart.identifier
    );
    if (!end) return;

    const dx = end.clientX - touchStart.clientX;
    const dy = end.clientY - touchStart.clientY;
    touchStart = null;

    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      stepPanel(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  byId("guide-grid").addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (link) revealLinkedPanel(link.hash);
  });

  window.addEventListener("hashchange", () => revealLinkedPanel(location.hash));

  showPanel(0);
  revealLinkedPanel(location.hash);
  carousel.classList.add("is-ready");
  toolbar.hidden = false;
}

wirePitCarousel();
boot();
