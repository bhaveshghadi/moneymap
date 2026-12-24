// Icons that go with a category's name: everyday words (Indian ones too) first, then the icons' own names.
import { icons } from 'lucide-react';

const pascal = (kebab: string) => kebab.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');

/** Every icon the app can draw, as stored on a category ("shopping-basket"). */
export const ALL_ICONS: string[] = Object.keys(icons)
  .map((k) => k.replace(/([a-z])([A-Z0-9])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase())
  .filter((k) => pascal(k) in icons && k.length <= 48);

// "words that mean it": "icons, best first"
const WORDS: [string, string][] = [
  ['grocery groceries kirana ration supermarket dmart bigbasket provisions', 'shopping-basket shopping-cart wheat carrot store'],
  ['quick blinkit zepto instamart delivery', 'bike package shopping-basket timer truck'],
  ['vegetable sabzi sabji bhaji veggies', 'carrot salad leafy-green sprout shopping-basket'],
  ['fruit', 'apple cherry banana grape citrus'],
  ['milk dairy doodh curd paneer', 'milk glass-water cup-soda egg'],
  ['egg', 'egg egg-fried'],
  ['meat chicken mutton nonveg', 'drumstick beef ham'],
  ['fish seafood', 'fish waves'],
  ['rice atta flour dal grain', 'wheat soup shopping-basket'],
  ['bakery bread', 'croissant sandwich cake-slice wheat'],
  ['food meal lunch dinner breakfast tiffin mess canteen khana', 'utensils soup salad sandwich pizza'],
  ['dining restaurant hotel eatery', 'utensils-crossed utensils chef-hat wine pizza'],
  ['swiggy zomato takeaway parcel', 'bike pizza package utensils'],
  ['snack snacks chips farsan namkeen', 'popcorn cookie pizza sandwich'],
  ['pizza', 'pizza'],
  ['sweet sweets mithai dessert chocolate', 'candy cake-slice cookie ice-cream-cone'],
  ['icecream ice', 'ice-cream-cone ice-cream-bowl snowflake'],
  ['tea chai coffee cafe', 'coffee cup-soda bean'],
  ['juice drink drinks beverage soda', 'cup-soda glass-water citrus'],
  ['alcohol beer wine bar liquor party pub', 'beer wine martini party-popper'],
  ['cigarette smoking tobacco', 'cigarette'],
  ['cook kitchen utensil', 'cooking-pot chef-hat utensils microwave'],
  ['petrol diesel fuel cng', 'fuel car gauge'],
  ['car', 'car car-front fuel wrench'],
  ['bike motorcycle scooter scooty twowheeler', 'bike fuel wrench gauge'],
  ['cycle bicycle', 'bike'],
  ['cab taxi uber ola rapido auto rickshaw', 'car-taxi-front car map-pin'],
  ['transport travel commute conveyance', 'bus train-front plane car-taxi-front map'],
  ['bus', 'bus bus-front ticket'],
  ['train railway irctc', 'train-front ticket luggage'],
  ['metro local', 'tram-front train-front train-track'],
  ['flight plane airport air', 'plane plane-takeoff luggage ticket'],
  ['ship ferry boat cruise', 'ship sailboat anchor'],
  ['trip holiday vacation tour tourism', 'luggage plane tree-palm map camera'],
  ['stay room lodge oyo airbnb hotels', 'bed-double hotel key-round luggage'],
  ['beach goa', 'tree-palm umbrella waves sun'],
  ['trek trekking camping mountain hill', 'mountain tent footprints map'],
  ['parking', 'circle-parking car'],
  ['tyre tyres tire tires wheel', 'car wrench gauge circle-dot'],
  ['toll fastag highway', 'milestone car ticket'],
  ['service servicing garage mechanic puncture', 'wrench hammer car settings'],
  ['repair repairs maintenance plumber carpenter', 'wrench hammer drill paint-roller'],
  ['electrician', 'plug-zap wrench lightbulb'],
  ['paint painting renovation interior', 'paint-roller paintbrush hammer house'],
  ['shopping mall purchase amazon flipkart online', 'shopping-bag shopping-cart package store'],
  ['clothes clothing dress fashion apparel saree myntra', 'shirt shopping-bag scissors'],
  ['shoes footwear chappal sandal', 'footprints shopping-bag'],
  ['jewellery jewelry ornament ring', 'gem crown sparkles'],
  ['gold silver', 'gem coins crown'],
  ['watch', 'watch clock'],
  ['bag bags luggage', 'briefcase luggage backpack shopping-bag'],
  ['glasses spectacles optician eye lens', 'glasses eye'],
  ['tailor stitching alteration', 'scissors shirt ruler'],
  ['laundry dhobi ironing drycleaning washing', 'washing-machine shirt wind'],
  ['mobile phone recharge airtel jio vodafone vi', 'smartphone phone signal'],
  ['internet wifi broadband fiber', 'wifi router globe'],
  ['landline telephone call', 'phone phone-call'],
  ['laptop computer pc', 'laptop monitor keyboard mouse'],
  ['electronics gadget gadgets electronic', 'plug-zap laptop headphones smartphone tv'],
  ['appliance appliances fridge refrigerator', 'refrigerator washing-machine microwave plug'],
  ['ac airconditioner cooler', 'air-vent snowflake fan'],
  ['fan', 'fan wind'],
  ['headphone earphone audio speaker', 'headphones speaker music'],
  ['camera photo photography', 'camera image'],
  ['printer print xerox photocopy', 'printer file-text'],
  ['electricity light power current bijli bill msedcl', 'zap lightbulb plug-zap plug'],
  ['solar', 'sun zap'],
  ['water paani tanker', 'droplets droplet glass-water waves'],
  ['gas lpg cylinder png', 'flame cylinder cooking-pot'],
  ['utility utilities', 'plug-zap zap droplets house-plug'],
  ['garbage trash waste', 'trash-2 recycle'],
  ['house home housing ghar flat apartment', 'house building-2 door-open sofa'],
  ['rent landlord deposit', 'key house key-round building-2'],
  ['society association', 'building-2 building users'],
  ['household housekeeping', 'house-plug house lamp spray-can'],
  ['cleaning cleaner toiletries detergent soap', 'spray-can brush sparkles washing-machine'],
  ['furniture sofa bed', 'sofa bed-double armchair lamp'],
  ['decor decoration plants', 'lamp flower-2 frame sofa'],
  ['garden gardening plant nursery mali', 'flower-2 sprout shovel trees'],
  ['farm farming agriculture tractor', 'tractor wheat sprout'],
  ['maid servant domestic helper bai help', 'hand-helping brush spray-can users'],
  ['driver', 'car user'],
  ['security watchman guard', 'shield-check shield lock'],
  ['doctor hospital medical clinic health treatment', 'stethoscope heart-pulse hospital activity'],
  ['medicine medicines pharmacy chemist tablet', 'pill tablets syringe heart-pulse'],
  ['dentist dental teeth tooth', 'smile stethoscope'],
  ['test lab checkup blood', 'test-tube microscope droplet activity'],
  ['vaccine injection', 'syringe'],
  ['ambulance emergency', 'ambulance siren'],
  ['mental therapy counselling', 'brain heart-handshake'],
  ['gym fitness exercise workout protein', 'dumbbell activity heart-pulse trophy'],
  ['yoga meditation', 'flower-2 heart-pulse sun'],
  ['swimming swim pool', 'waves droplets'],
  ['sport sports cricket football badminton', 'trophy volleyball medal dumbbell'],
  ['salon parlour parlor haircut barber hair', 'scissors sparkles'],
  ['beauty cosmetics makeup skincare spa personal care', 'sparkles spray-can flower-2 scissors'],
  ['entertainment fun outing', 'clapperboard party-popper ticket gamepad-2'],
  ['movie movies cinema film theatre pvr', 'clapperboard film popcorn ticket'],
  ['netflix ott hotstar prime tv dth cable', 'tv clapperboard monitor-play'],
  ['subscription subscriptions membership renewal', 'repeat calendar-sync credit-card'],
  ['music spotify concert guitar', 'music headphones guitar mic'],
  ['game games gaming playstation', 'gamepad-2 joystick dices puzzle'],
  ['hobby hobbies craft', 'palette puzzle paintbrush guitar'],
  ['art drawing', 'palette paintbrush pencil'],
  ['software app apps cloud hosting domain', 'app-window cloud server code'],
  ['ai chatgpt claude', 'bot sparkles brain'],
  ['education school college fees tuition exam', 'graduation-cap school backpack pencil'],
  ['course courses class classes coaching training', 'graduation-cap presentation book-open'],
  ['book books novel library', 'book-open library book'],
  ['newspaper magazine news', 'newspaper'],
  ['stationery pen notebook', 'pencil notebook-pen paperclip ruler'],
  ['kid kids child children baby childcare creche daycare', 'baby blocks toy-brick backpack'],
  ['toy toys', 'toy-brick blocks puzzle rocket'],
  ['diaper', 'baby'],
  ['pet pets dog', 'paw-print dog bone'],
  ['cat', 'cat paw-print'],
  ['bird', 'bird paw-print'],
  ['family parents mom dad mother father wife husband', 'users heart house hand-heart'],
  ['friend friends', 'users smile handshake'],
  ['gift gifts present', 'gift party-popper cake'],
  ['birthday anniversary', 'cake gift party-popper'],
  ['wedding marriage shaadi', 'heart gem gift party-popper'],
  ['festival diwali holi ganpati eid christmas celebration', 'party-popper sparkles flame gift'],
  ['charity donation ngo daan', 'heart-handshake hand-heart hand-coins'],
  ['temple puja pooja religious mandir church mosque god', 'flame flower-2 church bell'],
  ['insurance policy lic premium', 'shield-check umbrella heart-pulse file-check'],
  ['tax taxes gst tds itr', 'landmark receipt percent file-text'],
  ['bank banking charges fee', 'landmark receipt credit-card banknote'],
  ['fine penalty challan', 'gavel siren receipt'],
  ['legal lawyer court', 'scale gavel file-text'],
  ['government document passport licence license', 'landmark id-card file-text stamp'],
  ['loan emi debt borrow', 'hand-coins landmark calendar-clock percent'],
  ['credit card', 'credit-card wallet-cards receipt'],
  ['cash atm withdrawal', 'banknote wallet coins'],
  ['interest', 'percent trending-up piggy-bank'],
  ['invest investment investments sip mutual fund funds', 'trending-up chart-line sprout piggy-bank'],
  ['stock stocks share shares trading demat', 'chart-candlestick trending-up chart-line'],
  ['dividend', 'coins hand-coins trending-up'],
  ['capital gain gains profit', 'trending-up chart-line coins'],
  ['crypto bitcoin', 'bitcoin coins'],
  ['saving savings fd rd ppf', 'piggy-bank vault coins landmark'],
  ['pension retirement epf nps pf', 'piggy-bank umbrella armchair'],
  ['salary wages payroll pay income stipend', 'briefcase banknote wallet building-2'],
  ['bonus incentive award prize', 'trophy gift award coins'],
  ['business work office freelance consulting client', 'briefcase laptop building-2 handshake'],
  ['commission', 'percent handshake hand-coins'],
  ['cashback reward rewards offer discount coupon', 'badge-percent ticket-percent coins gift'],
  ['refund return reimbursement', 'rotate-ccw undo-2 receipt hand-coins'],
  ['rental tenant', 'key-round house building-2'],
  ['sale sold selling olx scrap', 'tag tags hand-coins recycle'],
  ['courier post postage shipping', 'package truck mail'],
  ['tip tips', 'hand-coins coins'],
  ['lent borrowed owed', 'hand-coins handshake'],
  ['transfer', 'arrow-left-right repeat'],
  ['hosteling hostel pg', 'bed-single building-2 key'],
  ['event events ticket tickets', 'ticket calendar party-popper'],
  ['lottery gambling', 'dices ticket clover'],
  ['tools hardware', 'hammer wrench drill'],
  ['other others misc miscellaneous general extra', 'shapes ellipsis tag box'],
];

const have = new Set(ALL_ICONS);
const BY_WORD = new Map<string, string[]>();
for (const [words, list] of WORDS) {
  const good = list.split(' ').filter((i) => have.has(i));
  for (const w of words.split(' ')) BY_WORD.set(w, [...(BY_WORD.get(w) ?? []), ...good]);
}

const SKIP = new Set(['and', 'the', 'for', 'my', 'our', 'of', 'to', 'in', 'on', 'a', 'expense', 'expenses', 'spending', 'money', 'monthly', 'new']);
const single = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** Icons for a name or a search, best first; [] when nothing fits. */
export function suggestIcons(text: string, limit = 8): string[] {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !SKIP.has(w));
  const score = new Map<string, number>();
  const add = (icon: string, n: number) => score.set(icon, (score.get(icon) ?? 0) + n);
  for (const w of words) {
    const one = single(w);
    const exact = BY_WORD.get(w) ?? BY_WORD.get(one);
    exact?.forEach((icon, i) => add(icon, 100 - i * 5));
    if (!exact && w.length >= 3) {
      // still typing ("groc"): the first few words it could become
      const near = [...BY_WORD.keys()].filter((k) => k.startsWith(w)).slice(0, 3);
      near.forEach((k, n) => BY_WORD.get(k)!.forEach((icon, i) => add(icon, 60 - n * 10 - i * 5)));
    }
    if (one.length < 3) continue;
    for (const icon of ALL_ICONS) {
      const parts = icon.split('-');
      if (parts.includes('off') && !words.includes('off')) continue; // crossed-out versions
      if (parts.includes(one) || parts.includes(w)) add(icon, exact ? 4 : 50 - parts.length * 4);
      else if (parts.some((p) => p.startsWith(one))) add(icon, exact ? 1 : 25 - parts.length * 4);
    }
  }
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([icon]) => icon);
}
