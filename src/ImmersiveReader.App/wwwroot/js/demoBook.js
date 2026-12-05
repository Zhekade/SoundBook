/**
 * Демонстраційний розділ для Зрізу 1a (23 абзаци: індекси 0..22).
 * Спроектовано для послідовної перевірки:
 * - Сцена 1 (0..5): дощ надворі (rain_light, outdoor) + melancholy_drama + passing_mention на [3].
 * - Сцена 2 (6..11): кімната з каміном (rain_light НЕ перезапускається, лише змінює gain і стає глухим через indoorFilter: true; fireplace із zone="inside" обходить фільтр вікна) + calm_cozy.
 * - Сцена 3 (12..17): нічна вулиця (city_traffic) + melancholy_drama + автозапуск пісні playing_in_scene на [14] (згасає при виході за [17] або при скролі назад вище [14]).
 * - Сцена 4 (18..22): естакада у шторм (wind_howling + thunderstorm + mystery_tension).
 */

/**
 * Сюди користувач підставляє реальні previewUrl із поля "previewUrl" відповіді iTunes Search API:
 *   https://itunes.apple.com/search?term=The+Doors+Riders+on+the+Storm&media=music&entity=song&limit=1
 *   https://itunes.apple.com/search?term=Rush+Tom+Sawyer&media=music&entity=song&limit=1
 * За відсутності URL система нічого не вигадує і чесно показує попередження в консолі та Debug HUD.
 */
export const USER_DEMO_PREVIEW_URLS = {
  ridersOnTheStorm: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/ba/1d/59/ba1d598c-e369-bb90-178d-de4be5ec642b/mzaf_14953698594657028707.plus.aac.p.m4a",
  tomSawyer: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/91/ee/57/91ee5792-055c-dc77-8106-8c445f0fe135/mzaf_7108802000031123204.plus.aac.p.m4a"
};

function stripHtmlTags(html) {
  return html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

const rawParagraphs = [
  // === СЦЕНА 1: Нічний дощ у провулку (0..5) ===
  {
    isHeading: true,
    contentHtml: "Розділ 1. Опівнічний сектор Аркадії"
  },
  {
    contentHtml: "Осіння мряка повільно осідала на потрісканий асфальт старого кварталу. Ліхтарі мерехтіли крізь густу завісу крапель, розливаючи бліді бурштинові кола на мокрій бруківці."
  },
  {
    contentHtml: "Марко підняв комір куртки й зупинився біля зачиненого кіоску зі старими вініловими платівками. Холодна вода стікала з дашка прямо під ноги, відбиваючи неонові вивіски сусідніх веж."
  },
  {
    contentHtml: "За склом вітрини виднівся пожовклий конверт альбому з написом <em>Riders on the Storm</em> — хтось колись приклеїв до кутика цінник від руки, але фарба давно вицвіла. Марко лише усміхнувся спогаду й рушив далі до дверей майстерні."
  },
  {
    contentHtml: "У порожньому провулку кожен крок лунав приглушено, ніби місто затамувало подих перед довгою нічною зміною."
  },
  {
    contentHtml: "Він дістав важкий латунний ключ, провернув замок і штовхнув дубові двері всередину."
  },

  // === СЦЕНА 2: Кімната з каміном, дощ лишається за вікном (6..11) ===
  {
    contentHtml: "У майстерні одразу огорнуло сухе тепло. Двері за спиною щільно зачинилися, і вуличний дощ перетворився на тихе, глухе шарудіння за товстим склом мансардного вікна."
  },
  {
    contentHtml: "У цегляному каміні під стіною рівно потріскували сухі соснові поліна, розсипаючи дрібні іскри на чавунну решітку. Живий вогонь відкидав м'які рухливі тіні на полиці з паяльниками й розібраними касетними деками."
  },
  {
    contentHtml: "Марко скинув мокру куртку на спинку крісла, поставив на стіл металевий кухоль із гарячим чаєм і розгорнув старий блокнот зі схемами ретранслятора."
  },
  {
    contentHtml: "— Якщо сигнал досі йде з північної щогли, — тихо промовив він сам до себе, вдивляючись у позначки олівцем, — значить, хтось підтримує живлення вручну."
  },
  {
    contentHtml: "Поліна в каміні тихо осіли, випустивши теплий дух смоли, а за шибкою так само неквапливо стікали дощові струмені."
  },
  {
    contentHtml: "Залишатися більше не було часу: до півночі залишалося менше пів години. Він схопив діагностичний сканер, накинув куртку і спустився сходами до виходу на головний проспект."
  },

  // === СЦЕНА 3: Нічний проспект мегаполіса + дієгетична пісня (12..17) ===
  {
    contentHtml: "Головна магістраль зустріла його безупинним гулом нічного трафіку. Повз тротуар із шипінням проносилися вантажні шатли й таксі, розрізаючи темряву червоними смугами габаритів."
  },
  {
    contentHtml: "На перехресті біля входу до підземної аркади світилася широка скляна галерея, де попри пізню годину ще працював цілодобовий радіопавільйон."
  },
  {
    contentHtml: "Щойно Марко порівнявся з відчиненими дверима павільйону, з підвісних вуличних колонок на повну потужність увірвалася <em>Tom Sawyer</em> гурту <strong>Rush</strong> — пружний синтезаторний риф миттєво перекрив гул проспекту."
  },
  {
    contentHtml: "Він мимоволі сповільнив крок, підлаштовуючи дихання під чіткий ритм ударних, поки перевіряв частоту маячка на екрані сканера."
  },
  {
    contentHtml: "Стрілка індикатора впевнено вказувала вгору — туди, де над дахами кварталу здіймався сталевий перехід верхньої естакади."
  },
  {
    contentHtml: "Музика за спиною почала віддалятися, коли він звернув на металеві гвинтові сходи технічного підйому."
  },

  // === СЦЕНА 4: Верхня естакада у шквальний вітер і грозу (18..22) ===
  {
    contentHtml: "На висоті тридцяти метрів міський затишок зник миттєво: відкриту естакаду наскрізь продував крижаний шквальний вітер, що завивав у натягнутих сталевих тросах."
  },
  {
    contentHtml: "Десь за річкою глухо прокотився перший розкіт грози, і важкі низькі хмари спалахнули блідим фіолетовим відблиском."
  },
  {
    contentHtml: "Марко міцніше вхопився за холодні поручні мосту, просуваючись проти поривів вітру до вузлової антени на самому краю прольоту."
  },
  {
    contentHtml: "На корпусі ретранслятора ритмічно блимав зелений світлодіод очікування — лінія зв'язку була живою й чекала на ключ доступу."
  },
  {
    contentHtml: "Він підключив кабель термінала, прикриваючи екран долонею від поривів бурі, і натиснув клавішу передачі."
  }
];

export const demoBook = {
  schemaVersion: 1,
  id: "demo-arcadia-01",
  title: "Опівнічний сектор Аркадії (Демо Зрізу 1a)",
  author: "Тестовий стенд аудіорушія",
  chapterId: "demo-ch-1",
  contentHash: "arcadia_ch1_v1",
  paragraphs: rawParagraphs.map((item, index) => {
    const plainText = stripHtmlTags(item.contentHtml);
    return {
      index,
      contentHtml: item.contentHtml,
      plainText,
      wordCount: plainText.split(/\s+/).filter(Boolean).length,
      isHeading: Boolean(item.isHeading),
      isEpigraph: Boolean(item.isEpigraph)
    };
  })
};

export const demoCueSheet = {
  analyzerVersion: 1,
  chapterId: "demo-ch-1",
  contentHash: "arcadia_ch1_v1",
  analyzerSource: "preset",
  scenes: [
    {
      fromParagraph: 0,
      toParagraph: 5,
      environments: [
        { type: "rain_light", intensity: 0.65 }
      ],
      mood: { theme: "melancholy_drama", intensity: 0.50 },
      indoorFilter: false,
      summaryLabel: "Сцена 1: Нічний дощ у провулку"
    },
    {
      fromParagraph: 6,
      toParagraph: 11,
      environments: [
        { type: "rain_light", intensity: 0.45 },
        { type: "fireplace", intensity: 0.65 }
      ],
      mood: { theme: "calm_cozy", intensity: 0.55 },
      indoorFilter: true,
      summaryLabel: "Сцена 2: Майстерня з каміном (дощ за вікном)"
    },
    {
      fromParagraph: 12,
      toParagraph: 17,
      environments: [
        { type: "city_traffic", intensity: 0.60 }
      ],
      mood: { theme: "melancholy_drama", intensity: 0.45 },
      indoorFilter: false,
      summaryLabel: "Сцена 3: Нічний проспект і радіопавільйон"
    },
    {
      fromParagraph: 18,
      toParagraph: 22,
      environments: [
        { type: "wind_howling", intensity: 0.75 },
        { type: "thunderstorm", intensity: 0.45 }
      ],
      mood: { theme: "mystery_tension", intensity: 0.60 },
      indoorFilter: false,
      summaryLabel: "Сцена 4: Верхня естакада у бурю"
    }
  ],
  songTriggers: [
    {
      triggerId: "arcadia_ch1_v1:p3:riders-on-the-storm",
      paragraph: 3,
      role: "passing_mention",
      artist: "The Doors",
      title: "Riders on the Storm",
      verbatimQuote: "Riders on the Storm",
      searchQuery: "The Doors Riders on the Storm",
      fadeOutAtParagraph: 5
    },
    {
      triggerId: "arcadia_ch1_v1:p14:tom-sawyer",
      paragraph: 14,
      role: "playing_in_scene",
      artist: "Rush",
      title: "Tom Sawyer",
      verbatimQuote: "Tom Sawyer",
      searchQuery: "Rush Tom Sawyer",
      fadeOutAtParagraph: 17
    }
  ]
};

export const demoResolvedTracks = {
  "arcadia_ch1_v1:p3:riders-on-the-storm": {
    triggerId: "arcadia_ch1_v1:p3:riders-on-the-storm",
    providerTrackId: "",
    provider: "itunes",
    title: "Riders on the Storm",
    artist: "The Doors",
    album: "L.A. Woman",
    artworkUrl: "",
    previewUrl: USER_DEMO_PREVIEW_URLS.ridersOnTheStorm,
    attributionUrl: ""
  },
  "arcadia_ch1_v1:p14:tom-sawyer": {
    triggerId: "arcadia_ch1_v1:p14:tom-sawyer",
    providerTrackId: "",
    provider: "itunes",
    title: "Tom Sawyer",
    artist: "Rush",
    album: "Moving Pictures",
    artworkUrl: "",
    previewUrl: USER_DEMO_PREVIEW_URLS.tomSawyer,
    attributionUrl: ""
  }
};

export function runDemoSelfChecks() {
  const total = demoBook.paragraphs.length;
  console.assert(total >= 20 && total <= 25, `[demoBook] Очікувалося 20..25 абзаців, отримано ${total}`);

  let expectedStart = 0;
  for (const scene of demoCueSheet.scenes) {
    console.assert(
      scene.fromParagraph === expectedStart,
      `[demoBook] Розрив або накладання сцен: очікувався початок ${expectedStart}, отримано ${scene.fromParagraph}`
    );
    console.assert(
      scene.toParagraph >= scene.fromParagraph && scene.toParagraph < total,
      `[demoBook] Некоректна межа toParagraph=${scene.toParagraph}`
    );
    expectedStart = scene.toParagraph + 1;
  }
  console.assert(
    expectedStart === total,
    `[demoBook] Сцени покривають не всі абзаци: покрито до ${expectedStart - 1}, усього ${total - 1}`
  );

  for (const trigger of demoCueSheet.songTriggers) {
    const paragraph = demoBook.paragraphs[trigger.paragraph];
    console.assert(Boolean(paragraph), `[demoBook] Тригер посилається на неіснуючий абзац ${trigger.paragraph}`);
    if (paragraph) {
      const normalizedParagraph = paragraph.plainText.toLowerCase();
      const normalizedQuote = trigger.verbatimQuote.toLowerCase();
      console.assert(
        normalizedParagraph.includes(normalizedQuote),
        `[demoBook] verbatimQuote "${trigger.verbatimQuote}" відсутня в тексті абзацу [${trigger.paragraph}]`
      );
    }
  }
}
