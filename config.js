// ---------------------------------------------------------------
// Site settings. Only edit this file if you change Supabase project
// or want to change the colour tiers.
// The publishable key is SAFE to be public (it is made for websites).
// NEVER paste a "secret" / "service_role" key here.
// ---------------------------------------------------------------
window.DEMON_LIST = {
  siteName: "Obby World Demon List",   // shown in the top bar and the browser tab
  theme: "dark",                       // "dark", "light" or "midnight" (colours live in theme.css)
  supabaseUrl: "https://vjmothichvtapvhhcicg.supabase.co",
  publishableKey: "sb_publishable_up7Rd87ITVu5TgoXB1-rFw_yPcRVd1y",

  // Colour tiers, hardest to easiest. Change min/max/colour/label freely.
  // The 'legacy' tier is used for levels with no rank.
  tiers: [
    { id: "t1", label: "Top 10",    min: 1,  max: 10,  color: "#ff5d73" },
    { id: "t2", label: "11–25",     min: 11, max: 25,  color: "#ff9a3c" },
    { id: "t3", label: "26–50",     min: 26, max: 50,  color: "#ffd447" },
    { id: "t4", label: "51–75",     min: 51, max: 75,  color: "#46d9a4" },
    { id: "t5", label: "76–100",    min: 76, max: 100, color: "#4fb0ff" },
    { id: "legacy", label: "Legacy", min: null, max: null, color: "#8c88b0" }
  ],
  mainListMax: 50   // ranks 1-50 = main list, 51-100 = extended list
};
