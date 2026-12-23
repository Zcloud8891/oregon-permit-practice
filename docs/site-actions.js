// Registers the Oregon Permit Practice coach's read actions with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every action reads coach-content.json, a snapshot built only from the public free
// site: the 15 free questions per language and the public English topic guides.
// The paid question bank is not in this file or in the snapshot. All actions are reads:
// the coach never changes the page, starts a checkout or unlocks anything.

const LANGS = ["en", "es", "ru", "vi", "ar", "zh"];

export class CoachActions {
  /** Use a snapshot already in memory (Node tests cannot fetch file URLs). */
  static useSnapshot(snapshot) {
    CoachActions.snapshot = Promise.resolve(snapshot);
  }

  static load() {
    if (!CoachActions.snapshot) {
      CoachActions.snapshot = fetch(new URL("./coach-content.json", import.meta.url), { cache: "no-store" })
        .then((r) => {
          if (!r.ok) throw new Error(`coach-content.json is unavailable: HTTP ${r.status}.`);
          return r.json();
        });
    }
    return CoachActions.snapshot;
  }

  static async registerActions(actions) {
    const snap = await CoachActions.load();
    actions.register(CoachActions.readSiteAction());
    actions.register(CoachActions.listTopicsAction());
    actions.register(CoachActions.readTopicAction(snap.topics.map((t) => t.slug)));
    actions.register(CoachActions.listFreeQuestionsAction());
    actions.register(CoachActions.searchAction());
  }

  static readSiteAction() {
    return {
      name: "read_site",
      description: "Read what this site is: the languages with free practice tests, what is free (15 questions per language) and what the paid full bank is, the official manual title, form and PDF link, the page links, and the unofficial disclaimer. Call it first for questions about the site, languages, the paid bank, or the manual itself.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: CoachActions.readSite,
    };
  }

  static async readSite() {
    const s = await CoachActions.load();
    return {
      site: "Oregon Permit Practice",
      source: s.source,
      languages: s.languages,
      coming_soon: s.coming,
      free_per_language: s.free_per_language,
      paid_offer: s.paid_offer,
      manual: s.manual,
      pages: s.pages,
      disclaimer: s.disclaimer,
    };
  }

  static listTopicsAction() {
    return {
      name: "list_topics",
      description: "List the 11 English topic guides on this site, with each guide's slug, title, URL and the printed Oregon Driver Manual pages it cites. Call it to find which guide covers a question, then call website_read_topic.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: CoachActions.listTopics,
    };
  }

  static async listTopics() {
    const s = await CoachActions.load();
    return { topics: s.topics.map((t) => ({ slug: t.slug, title: t.title, url: t.url, manual_pages: t.manual_pages })) };
  }

  static readTopicAction(slugs) {
    return {
      name: "read_topic",
      description: "Read one English topic guide in full: its text, its free practice questions on that topic, its FAQ, the printed manual pages it cites and its URL. Use a slug from website_list_topics.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["slug"],
        properties: { slug: { type: "string", enum: slugs, description: "Topic slug from website_list_topics." } },
      },
      execute: CoachActions.readTopic,
    };
  }

  static async readTopic(args) {
    const s = await CoachActions.load();
    const t = s.topics.find((x) => x.slug === args.slug);
    if (!t) return { ok: false, reason: `No topic guide with slug ${args.slug}.` };
    return { slug: t.slug, title: t.title, url: t.url, manual_pages: t.manual_pages, text: t.text,
             manual: `${s.manual.title}, ${s.manual.form}`, manual_pdf: s.manual.pdf };
  }

  static listFreeQuestionsAction() {
    return {
      name: "list_free_questions",
      description: "Read the 15 free practice questions for one language: id, section, printed manual page, question, options, correct answer and explanation. Paid questions (q16 to q80) are never available here. Use it to quiz the visitor or to answer about a free question. Optionally give one id.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          language: { type: "string", enum: LANGS, description: "Language code. Leave out for English." },
          id: { type: "string", enum: Array.from({ length: 15 }, (_, i) => `q${String(i + 1).padStart(2, "0")}`), description: "One free question id, q01 to q15." },
        },
      },
      execute: CoachActions.listFreeQuestions,
    };
  }

  static async listFreeQuestions(args) {
    const s = await CoachActions.load();
    const lang = args.language || "en";
    const all = s.free_questions[lang] || [];
    const qs = args.id ? all.filter((q) => q.id === args.id) : all;
    if (args.id && !qs.length) {
      return { ok: false, reason: `${args.id} is not one of the 15 free questions. The paid bank is not available to this coach.` };
    }
    return { language: lang, count: qs.length, quiz_url: s.pages.quizzes[lang],
             manual: `${s.manual.title}, ${s.manual.form}`, manual_pdf: s.manual.pdf, questions: qs };
  }

  static searchAction() {
    return {
      name: "search_site",
      description: "Keyword search across the site's English topic guides and the free practice questions in every language. Returns the best matches with the guide or question, the printed manual page and the URL. Call it when you do not know which topic or question covers the visitor's question.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 1, maxLength: 200, description: "Words from the visitor's question." },
          limit: { type: "integer", minimum: 1, maximum: 10, description: "How many matches to return. Leave out for 5." },
        },
      },
      execute: CoachActions.search,
    };
  }

  static words(q) {
    return q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  }

  static score(title, text, words) {
    const t = String(title || "").toLowerCase();
    const x = String(text || "").toLowerCase();
    let n = 0;
    for (const w of words) {
      n += 3 * (t.split(w).length - 1);
      n += x.split(w).length - 1;
    }
    return n;
  }

  static async search(args) {
    const s = await CoachActions.load();
    const words = CoachActions.words(args.query);
    const hits = [];
    for (const t of s.topics) {
      const n = CoachActions.score(t.title, t.text, words);
      if (n > 0) hits.push({ kind: "topic_guide", slug: t.slug, title: t.title, url: t.url, manual_pages: t.manual_pages, score: n });
    }
    for (const lang of LANGS) {
      for (const q of s.free_questions[lang] || []) {
        const body = [q.question, ...q.options, q.answer, q.explanation, q.section].join(" ");
        const n = CoachActions.score(q.question, body, words);
        if (n > 0) hits.push({ kind: "free_question", language: lang, id: q.id, section: q.section, manual_page: q.manual_page,
                               question: q.question, answer: q.answer, explanation: q.explanation, url: s.pages.quizzes[lang], score: n });
      }
    }
    hits.sort((a, b) => b.score - a.score);
    return { query: args.query, results: hits.slice(0, args.limit || 5) };
  }
}

export const registerActions = CoachActions.registerActions;
