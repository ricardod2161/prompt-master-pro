/* eslint-disable @typescript-eslint/no-explicit-any -- settings row shape varies per caller */
// Fills api_url/api_token in-memory for QR-paired (managed) units.
// Legacy units keep their own stored values untouched.

export async function hydrateManagedCredentials(supabase: any, settings: any): Promise<any> {
  if (!settings || settings.provisioning_mode !== "managed" || !settings.unit_id) return settings;
  const url = (Deno.env.get("EVOLUTION_SERVER_URL") ?? "").replace(/\/+$/, "");
  const { data: cred } = await supabase
    .from("whatsapp_instance_credentials")
    .select("instance_name, instance_token")
    .eq("unit_id", settings.unit_id)
    .maybeSingle();
  if (!url || !cred || cred.instance_name !== settings.instance_name) {
    settings.api_url = null;
    settings.api_token = null;
    return settings;
  }
  settings.api_url = url;
  settings.api_token = cred.instance_token;
  return settings;
}
