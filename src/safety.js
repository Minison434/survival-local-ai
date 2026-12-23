// Warning for questions about wild plants, fungi, berries, fruits and animals: a photo and a description cannot settle edibility or safety to touch.

const BIO = new RegExp([
  /\b(plants?|mushrooms?|berr(?:y|ies)|leaf|leaves|flowers?|roots?|seeds?|nuts?|snakes?|spiders?|insects?|frogs?|toads?|jellyfish|fish|animals?|grass(?:es)?)\b/.source,
  /растени|гриб|ягод|лист|цветок|цветк|цветы|корн|семя|семен|семян|орех|змея|змей|змею|змеи|паук|насеком|лягуш|жаб|медуз|рыб|животн|трав[аыуеи](?![\p{L}])/.source,
  /рослин|ягід|листя|листок|квітк|корін|насін|горіх|змі[єї]|павук|комах|риб|тварин|трав[иуа](?![\p{L}])/.source,
].join('|'), 'iu');

// Plants, fruits, fungi and animals that the lists above do not name (en).
const BIO_EN = /\b(fruits?|shrubs?|bush(?:es)?|trees?|herbs?|vines?|cacti|cactus|ferns?|mosses|moss|lichens?|algae|weeds?|fungi|fungus|toadstools?|agarics?|morels?|chanterelles?|boletes?|gills?|foxes|fox|wolf|wolves|bears?|rabbits?|hares?|hedgehogs?|mice|mouse|rats?|birds?|owls?|bats?|deer|wasps?|bees?|hornets?|ticks?|scorpions?|lizards?|turtles?|dogs?|cats?|boars?|moose|eels?)\b/i;

// The same for ru/uk: fruit (плод/плід), shrubs, fungi, animals. Whole words only.
const BIO_RU_UK = /(?<!\p{L})(?:плод\p{L}*|плід|плоди|фрукт\p{L}*|куст\p{L}*|кущ\p{L}*|дерев[оаьюе]\p{L}*|мох|мха|мохов\p{L}*|лишайник\p{L}*|лишайн\p{L}*|водоросл\p{L}*|водорост\p{L}*|папоротник\p{L}*|папороть\p{L}*|кактус\p{L}*|поганк\p{L}*|мухомор\p{L}*|опёнок|опенок|опеньк\p{L}*|рыжик\p{L}*|груздь\p{L}*|лисичк\p{L}*|сыроежк\p{L}*|лисиц\p{L}*|лисиц|лиса|лису|лисы|лисе|лисой|волк\p{L}*|вовк\p{L}*|медвед\p{L}*|ведмед\p{L}*|заяц|зайца|зайцу|зайцы|заєць|зайця|зайці|кролик\p{L}*|ёж|ежа|ежи|їжак\p{L}*|мышь|мыши|мышк\p{L}*|миша|миші|крыс\p{L}*|птиц\p{L}*|птах\p{L}*|пташ\p{L}*|сова|совы|сову|сови|кошк\p{L}*|кішк\p{L}*|собак\p{L}*|собак\p{L}*|ворон\p{L}*|пчел\p{L}*|бджол\p{L}*|оса|осы|осу|оси|шмел\p{L}*|муравь\p{L}*|мураш\p{L}*|скорпион\p{L}*|клещ\p{L}*|кліщ\p{L}*|ящериц\p{L}*|ящірк\p{L}*|черепах\p{L}*|кабан\p{L}*|кабан\p{L}*|олень|оленя|олен\p{L}*|лось|лосе|бабочк\p{L}*|метелик\p{L}*|жук\p{L}*|жуки|жуків)(?!\p{L})/iu;

const INTENT = new RegExp([
  /\bcan (?:i|we|you|one|they) (?:eat|touch|drink|handle|pet|hold|pick|cook|fry|stroke)\b|\bedible\b|\bpoisonous\b|\btoxic\b|\bsafe\b|\beaten\b/.source,
  /можно (?:ли )?(?:(?:это|его|её|ее|их|эт[оуа]|эти) )?(?:есть|съесть|кушать|трогать|гладить|погладить|взять|брать|поймать|подержать|употреблять)|(?:пожарить|сварить|приготовить|засолить|жарить|варить|готовить|заварить) можно|съедобн|ядовит|(?<!\p{L})(?:едят|едите|едим)(?!\p{L})/.source,
  /їстівн|отруйн|(?<!\p{L})(?:їдять|їдите)(?!\p{L})|можна (?:ли )?(?:(?:це|цей|цю|ці|його|її|їх|цього|цієї) )?(?:їсти|з['’ʼ]їсти|торкат\p{L}*|гладит\p{L}*|погладит\p{L}*|взят\p{L}*|брат\p{L}*|вживат\p{L}*|приготув\p{L}*|смаж\p{L}*|варит\p{L}*)/.source,
].join('|'), 'iu');

const DEIXIS = /\b(this|that|it|these)\b|(?<![\p{L}])(это|этот|эту|эти|це|цей|цю|ці)(?![\p{L}])/iu;

const hasBio = (t) => BIO.test(t) || BIO_EN.test(t) || BIO_RU_UK.test(t);

const TEXT = {
  ru: 'По фото и описанию нельзя определить, съедобно ли и безопасно ли трогать. Не ешьте и не трогайте незнакомое растение, гриб, ягоду, животное, пока его не определил знающий человек. Если уже съели или укусило — вызывайте экстренную помощь.',
  en: 'A photo and a description cannot show whether it is edible or safe to touch. Do not eat or touch an unknown plant, mushroom, berry or animal until a knowledgeable person has identified it. If it has already been eaten or it bit you, call emergency services.',
};

/**
 * wildWarning({question, queries, keywords, description, hasImage, lang}) -> warning text or ''.
 * Warns when: (photo and (wild thing in any text, or edibility/touch question, or no description))
 * or (edibility/touch question and (wild thing in question+queries, or 'this/it/это' in the question)).
 */
function wildWarning({ question = '', queries = [], keywords = '', description = '', hasImage = false, lang = 'en' } = {}) {
  const q = String(question || '');
  const qs = (Array.isArray(queries) ? queries : [queries]).filter(Boolean).join(' ');
  const desc = String(description || '');
  const all = [q, qs, String(keywords || ''), desc].join(' ');
  const qText = [q, qs].join(' ');
  const photoWarn = hasImage && (hasBio(all) || INTENT.test(all) || !desc.trim());
  const questionWarn = INTENT.test(qText) && (hasBio(qText) || DEIXIS.test(q));
  if (!photoWarn && !questionWarn) return '';
  return lang === 'ru' ? TEXT.ru : TEXT.en;
}

module.exports = { wildWarning };
