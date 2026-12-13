import { isEnglishLocale, t, type MessageCatalog } from "@/lib/i18n/translate";

type Route = {
  label: string;
  title: string;
  body: string;
  prompt: string;
  question: string;
};

const en = {
  title: "Metro or bus lanes?",
  heading: "Argument map",
  example: "Illustrative example",
  recommendation: "Start with dedicated bus lanes. Consider a metro where buses can no longer meet peak demand.",
  routes: {
    sure: {
      label: "Bus lanes", title: "What improves first?",
      body: "A dedicated lane lets buses bypass a traffic queue. The city can test it on one street before investing across the network.",
      prompt: "What to measure", question: "How many minutes does a rider save at rush hour?"
    },
    argued: {
      label: "Metro now", title: "Capacity comes at a cost",
      body: "A train can carry many more riders at once. But construction can disrupt travel for years, and new housing around stations is still an assumption.",
      prompt: "Open objection", question: "How will people get around during construction?"
    },
    case: {
      label: "Phased plan", title: "Where would rail pay off?",
      body: "Start with buses. If more frequent service still leaves riders behind on the busiest stretch, study a metro line there.",
      prompt: "What could change the verdict?", question: "Compare peak demand in one direction with the places available."
    },
    failed: {
      label: "Wait for funds", title: "What does waiting cost?",
      body: "More funding would widen the options. Without a funding date, riders lose time every day and the city learns nothing about whether a bus lane would help.",
      prompt: "When to reconsider", question: "If funding has a firm date and changes which options are feasible."
    }
  },
  tour: "Guided tour", pause: "Pause", resume: "Resume", replay: "Replay tour", next: "Next", restart: "Start over",
  rush: {
    open: "Test the scenario", title: "When do buses run out of room?", back: "Back to the map",
    note: "Fictional scenario · 80 places per bus, one direction, 08:00–09:00.",
    demand: "Riders in one hour", interval: "One bus every", minute: "min",
    trips: "{n} trips × 80 places", capacity: "{n} places/hour", spare: "{n} places to spare",
    shortage: "Short by {n} places", full: "Exactly at capacity", reset: "Reset", verdict: "Verdict in this scenario",
    fits: "Try bus lanes first. At this frequency the simulated service has room for everyone.",
    tight: "Every place is taken. One delayed bus could leave riders waiting.",
    more: "The current timetable falls short. Try more frequent buses and check if stops can handle them.",
    beyond: "Even a bus every minute leaves people waiting. Compare a metro with larger buses."
  }
};

const ro: typeof en = {
  title: "Metrou sau benzi de autobuz?",
  heading: "Harta argumentelor",
  example: "Exemplu ilustrativ",
  recommendation: "Începeți cu benzi dedicate autobuzelor. Luați în calcul metroul acolo unde autobuzele nu mai fac față la orele de vârf.",
  routes: {
    sure: {
      label: "Benzi de autobuz", title: "Ce câștigăm mai repede?",
      body: "O bandă dedicată scoate autobuzul din coada de mașini. Orașul poate testa schimbarea pe o singură arteră, înainte de a investi în toată rețeaua.",
      prompt: "Ce măsurăm", question: "Câte minute câștigă un călător la ora de vârf?"
    },
    argued: {
      label: "Metrou acum", title: "Capacitatea are un cost",
      body: "Un tren poate prelua mult mai mulți călători deodată. Dar șantierul poate dura ani, iar noile locuințe din jurul stațiilor rămân o ipoteză.",
      prompt: "Obiecție deschisă", question: "Cum circulă oamenii în anii de șantier?"
    },
    case: {
      label: "Plan în etape", title: "Unde ar merita metroul?",
      body: "Începeți cu autobuzele. Dacă nici cursele mai dese nu preiau toți călătorii pe cel mai aglomerat tronson, merită analizată o linie de metrou acolo.",
      prompt: "Ce poate schimba verdictul?", question: "Comparați cererea pe sens la ora de vârf cu numărul de locuri disponibile."
    },
    failed: {
      label: "Mai așteptăm", title: "Ce costă amânarea?",
      body: "Mai mulți bani ar lărgi opțiunile. Dar fără un termen de finanțare, călătorii pierd timp zilnic, iar orașul nu află dacă o bandă dedicată ar ajuta.",
      prompt: "Când reconsiderăm", question: "Dacă finanțarea are o dată certă și schimbă opțiunile disponibile."
    }
  },
  tour: "Tur ghidat", pause: "Pauză", resume: "Continuați", replay: "Reluați turul", next: "Mai departe", restart: "De la început",
  rush: {
    open: "Testați scenariul", title: "Când nu mai ajung autobuzele?", back: "Înapoi la hartă",
    note: "Simulare fictivă · 80 de locuri pe autobuz, un singur sens, 08:00–09:00.",
    demand: "Călători într-o oră", interval: "Un autobuz la fiecare", minute: "min",
    trips: "{n} de curse × 80 de locuri", capacity: "{n} de locuri/oră", spare: "{n} de locuri libere",
    shortage: "Lipsesc {n} de locuri", full: "Toate locurile sunt ocupate", reset: "Resetați", verdict: "Verdict în acest scenariu",
    fits: "Benzile dedicate merită testate primele. La această frecvență sunt suficiente locuri în simulare.",
    tight: "Toate locurile sunt ocupate. Un singur autobuz întârziat poate lăsa călători în stație.",
    more: "Programul actual nu ajunge. Încercați curse mai dese și verificați dacă stațiile pot prelua fluxul.",
    beyond: "Chiar și la un autobuz pe minut rămân călători în stație. Merită comparate metroul și autobuzele mai mari."
  }
};

export type RushCopy = typeof en.rush;

// Keep the site's translated trust words. Languages without the editorial walkthrough
// use their own existing question, points and objections, with no English controls.
export function mapCopy(catalog: MessageCatalog, locale: string) {
  const copy = locale === "ro" ? ro : isEnglishLocale(locale) ? en : null;
  const home = (key: string) => t(catalog, "home.landing." + key);
  const routes: typeof en.routes = copy?.routes ?? {
    sure: { label: home("path2"), title: home("path2"), body: home("point2"),
      prompt: t(catalog, "v4.map.openKind.WOULD_CHANGE"), question: home("open3") },
    argued: { label: home("path1"), title: home("open2"), body: home("point3"),
      prompt: t(catalog, "v4.map.openKind.OBJECTION"), question: home("open1") },
    case: { label: home("path3"), title: home("path3"), body: home("point1"),
      prompt: t(catalog, "v4.map.openKind.WOULD_CHANGE"), question: home("open3") },
    failed: { label: home("path4"), title: home("path4"), body: home("point2"),
      prompt: t(catalog, "v4.trust.DIDNT_HOLD"), question: home("point4") }
  };
  function branch(id: keyof typeof routes, key: string) {
    const route: Route = routes[id];
    return { ...route, id, trust: t(catalog, key) };
  }
  return {
    title: copy?.title ?? home("question"),
    heading: copy?.heading ?? t(catalog, "home.method3Title"),
    example: copy?.example ?? t(catalog, "home.exampleLabel"),
    answerLabel: t(catalog, "home.exampleAnswerLabel"),
    answer: copy?.recommendation ?? home("answer"),
    options: t(catalog, "v4.map.colPaths"),
    branches: [branch("sure", "v4.trust.SURE"), branch("argued", "v4.trust.STILL_ARGUED"),
      branch("case", "v4.trust.SURE_FOR_CASE"), branch("failed", "v4.trust.DIDNT_HOLD")],
    controls: copy && { tour: copy.tour, pause: copy.pause, resume: copy.resume, replay: copy.replay,
      next: copy.next, restart: copy.restart, rush: copy.rush }
  };
}

export type MapCopy = ReturnType<typeof mapCopy>;
