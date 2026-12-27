// Five main bottom-navigation tabs. Keep this order everywhere (mobile + web): Home, Discover, Create, Worlds, Profile.
export type AppTabName = "index" | "explore" | "create" | "worlds" | "profile";
export type AppTab = { name: AppTabName; label: string; icon: string; sf: string; route: string };

export const APP_TABS: AppTab[] = [
  { name: "index", label: "Home", icon: "home", sf: "house.fill", route: "/" },
  { name: "explore", label: "Discover", icon: "compass", sf: "safari.fill", route: "/explore" },
  { name: "create", label: "Create", icon: "add-circle", sf: "plus.circle.fill", route: "/create" },
  { name: "worlds", label: "Worlds", icon: "planet", sf: "globe.americas.fill", route: "/worlds" },
  { name: "profile", label: "Profile", icon: "person-circle", sf: "person.crop.circle.fill", route: "/profile" },
];
