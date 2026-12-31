import { needsFrequencyCheck } from '../src/news-topics.ts';
import type { NewsSubject, RawFeedItem } from '../src/types';

const subjects = {
  education: /\b(?:education(?:al)?|schools?|students?|teachers?|scholarships?|universities|university|examinations?)\b|शिक्षा|शैक्षिक|विद्यालय|विद्यार्थी|छात्रवृत्ति|शिक्षक|महाविद्यालय/iu,
  transport: /\b(?:transport(?:ation)?|traffic|roads?|highways?|driving licen[cs]es?|public transit|bus routes?)\b|यातायात|सवारी चालक|सडक|राजमार्ग|सवारी साधन|राइड सेयरिङ/iu,
  energy: /\b(?:energy|electricity|hydropower|hydroelectric|solar power|power outages?|power plants?|transmission lines?)\b|ऊर्जा|उर्जा|विद्युत(?!ीय)|बिजुली|प्रसारण लाइन|सौर्य ऊर्जा/iu,
  tech: /\b(?:cyber[ -]?security|cyberattacks?|data breaches?|ransomware|telecommunications?|broadband|internet outages?|data cent(?:er|re)s?|artificial intelligence|digital infrastructure|software vulnerabilities)\b|साइबर|दूरसञ्चार|दूरसंचार|ब्रोडब्यान्ड|डाटा सेन्टर|डेटा सेन्टर|कृत्रिम बुद्धिमत्ता|डिजिटल पूर्वाधार|इन्टरनेट सेवा अवरुद्ध/iu,
  safety: /\b(?:safety|recalls?|hazards?|disasters?|earthquakes?|floods?|landslides?|fire prevention|public security)\b|सुरक्षा(?! सेवा करार)|जोखिम|दुर्घटना|विपद्?|भूकम्प|बाढी|पहिरो|आगलागी|रिकल|(?:औषधि|खाद्य पदार्थ) फिर्ता/iu,
  banking: /\b(?:banks?|banking|nrb|microfinance|loans?|deposits?|depositors?|treasury bills?|development bonds?|interest rates?|monetary policy|foreign exchange|currency|remittances?|payment systems?|money laundering)\b|बैंक|बैङ्क|लघुवित्त|कर्जा|निक्षेप|बचतकर्ता|बचत फिर्ता|ऋणपत्र|ब्याजदर|व्याजदर|मौद्रिक नीति|विदेशी मुद्रा|विप्रेषण|भुक्तानी प्रणाली|सम्पत्ति शुद्धीकरण/iu,
  health: /\b(?:health(?:care)?|medical|hospitals?|medicines?|drugs?|vaccin\w*|disease\w*|ayurveda|public health)\b|स्वास्थ्य|अस्पताल|चिकित्सा|औषधि|औषधी|खोप|महामारी|आयुर्वेद|जनस्वास्थ्य|संक्रमण|सङ्क्रमण/iu,
} satisfies Record<NewsSubject, RegExp>;

// Routine online services belong to their issuing department. Only use broad
// digital-service terms when the publisher itself oversees ICT.
const techPublisher = /\b(?:information technology|telecommunications?|national information technology center|doit|nitc|mocit|nta)\b|सूचना प्रविधि|दूरसञ्चार|दूरसंचार/iu;
const techService = /\b(?:digital|software|websites?|online services?|information systems?|internet|e-government|cloud services?|IT policy)\b|डिजिटल|सफ्टवेयर|वेबसाइट|अनलाइन|इन्टरनेट|सूचना प्रणाली|विद्युतीय शासन|सूचना प्रविधि/iu;

// A notice can cover multiple subjects, for example a medicine recall.
export function matchesSubject(story: RawFeedItem, topic: NewsSubject): boolean {
  const headline = [story.title, story.titleEn].filter(Boolean).join(' ');
  // Ignore non-financial uses of “bank” without dropping other matches in the title.
  const text = topic === 'banking'
    ? headline.replace(/\b(?:power|blood|food|data|seed|experience)[ -]banks?\b|(?:पावर|अनुभव|ब्लड|रगत|बीउ)\s*(?:बैंक|बैङ्क)/giu, '')
    : headline;
  return subjects[topic].test(text) ||
    (topic === 'tech' && techPublisher.test(story.author?.department ?? story.source ?? '') && techService.test(headline)) ||
    (topic === 'banking' && /Nepal Rastra Bank|नेपाल राष्ट्र बैंक/i.test(story.author?.department ?? story.source ?? ''));
}

function isUrgent(story: RawFeedItem): boolean {
  return /\burgent(?:ly)?\b|जर[ुू]री|अत्यावश्यक|तत्कालै/iu.test(story.title + ' ' + (story.titleEn ?? ''));
}

const topics = Object.keys(subjects) as NewsSubject[];

export function classifyNotice(item: RawFeedItem) {
  const tags: (NewsSubject | 'urgent')[] = topics.filter(key => matchesSubject(item, key));
  if (isUrgent(item)) tags.push('urgent');
  return tags.length ? { ...item, tags } : item;
}

const dayMs = 86_400_000;
const nepalDay = (time: number) => Math.floor((time + 20_700_000) / dayMs);

// Count publication days so a batch upload cannot enable a filter on its own.
export function frequentFilters(stories: RawFeedItem[], now = Date.now()) {
  const today = nepalDay(now);
  const days = new Map<NewsSubject | 'urgent', Set<number>>();
  for (const story of stories) {
    if (!story?.tags || (story.status && story.status !== 'APPROVED')) continue;
    const date = Date.parse(story.publishedDate || story.createdAt || '');
    if (!Number.isFinite(date)) continue;
    const day = nepalDay(date);
    if (day > today || day <= today - 30) continue;
    for (const key of story.tags) {
      if (key !== 'urgent' && !needsFrequencyCheck(key)) continue;
      const dates = days.get(key) ?? new Set<number>();
      dates.add(day);
      days.set(key, dates);
    }
  }
  return new Set([...days].filter(([, dates]) =>
    dates.size >= 3 && Math.max(...dates) - Math.min(...dates) >= 7
  ).map(([key]) => key));
}
