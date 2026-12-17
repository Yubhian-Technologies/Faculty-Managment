import { CakeSlice, Candy, Coffee, CookingPot, CupSoda, Drumstick, Egg, GlassWater, IceCreamCone, Pizza, Popcorn, Sandwich, Soup, Utensils, type LucideIcon } from "lucide-react";

// Picked from the item's name; a tinted tile + a clean line icon, so a menu without photos still looks designed.
const KINDS: [RegExp, LucideIcon, string][] = [
  [/pizza/i, Pizza, "bg-orange-50 text-orange-600"],
  [/popcorn|corn/i, Popcorn, "bg-amber-50 text-amber-600"],
  [/burger|sandwich|sub|wrap|roll|sub\b|puff/i, Sandwich, "bg-yellow-50 text-yellow-700"],
  [/ice\s?cream|kulfi|sundae|cone/i, IceCreamCone, "bg-pink-50 text-pink-600"],
  [/cake|brownie|pastry|donut|doughnut|dessert/i, CakeSlice, "bg-rose-50 text-rose-600"],
  [/chocolate|candy|sweet|toffee/i, Candy, "bg-fuchsia-50 text-fuchsia-600"],
  [/coffee|tea|chai|latte|cappuccino/i, Coffee, "bg-stone-100 text-stone-600"],
  [/water|juice|lime|lemon/i, GlassWater, "bg-sky-50 text-sky-600"],
  [/cola|coke|pepsi|soda|drink|shake|milk|smoothie|sprite|fanta|thums/i, CupSoda, "bg-red-50 text-red-600"],
  [/noodle|pasta|soup|maggi|manchurian/i, Soup, "bg-lime-50 text-lime-700"],
  [/biryani|rice|curry|meal|thali|pulao/i, CookingPot, "bg-emerald-50 text-emerald-600"],
  [/chicken|nugget|wing|kebab|fry|lollipop/i, Drumstick, "bg-orange-50 text-orange-700"],
  [/egg/i, Egg, "bg-yellow-50 text-yellow-600"],
];

/** A food item's photo, or a neat icon tile chosen from its name when it has none. */
export function FoodThumb({ name, imageUrl, size = 48 }: { name: string; imageUrl?: string; size?: number }) {
  const [, Icon, tone] = KINDS.find(([re]) => re.test(name)) ?? [null, Utensils, "bg-slate-100 text-slate-600"];
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl ${imageUrl ? "bg-muted" : tone}`} style={{ width: size, height: size }}>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt={name} className="h-full w-full object-cover" />
      ) : (
        <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.75} role="img" aria-label={name} />
      )}
    </span>
  );
}
