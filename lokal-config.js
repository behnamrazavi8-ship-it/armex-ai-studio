// Public browser configuration only. Never put the Supabase service_role key here.
const productionPromptWorkshopHost = ["lokal-ai.net", "www.lokal-ai.net"].includes(window.location.hostname);
window.LOKAL_CONFIG = Object.freeze({
  supabaseUrl: "https://znendbwkmcldttugvwnr.supabase.co",
  supabaseAnonKey: "sb_publishable_vLAGY6MfqEWJVV_WQbD-Iw_gqjHEYVm",
  // Public publishable key for the isolated Prompt Workshop experiment only.
  promptWorkshopSupabaseUrl: productionPromptWorkshopHost ? "https://znendbwkmcldttugvwnr.supabase.co" : "https://pismnyrbbdrreugpxjcj.supabase.co",
  promptWorkshopSupabaseAnonKey: productionPromptWorkshopHost ? "sb_publishable_vLAGY6MfqEWJVV_WQbD-Iw_gqjHEYVm" : "sb_publishable_rZjBvvNW480IaFfGTF-ncA_QS6jUmSH"
});
