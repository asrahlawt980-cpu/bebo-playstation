
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = "https://xyodyozrcdevvozpyrcz.supabase.co";

const supabaseKey =
  "sb_publishable_M9fMzs8cgdm-wmoAvKK9cA_b3NZjqmi";

export const supabase = createClient(supabaseUrl, supabaseKey);
