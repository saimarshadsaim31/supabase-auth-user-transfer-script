const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');

// ────────────────────────────────────────────────
//          CHANGE THESE VALUES
// ────────────────────────────────────────────────
const SUPABASE_URL = 'https://uwfhashejjuzsfvvhxjp.supabase.co'; // destination supabase url
const SERVICE_ROLE_KEY = 'eyJhbGciO...'; // destination supabase service role key

const INPUT_FILE = 'old-users.json';           // your exported users from auth schema users table
const DELAY_MS = 10;                     // delay between requests
// ────────────────────────────────────────────────

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false
  }
});

// Helper: safely parse stringified JSON fields
function safeParse(metadata) {
  if (typeof metadata === 'string') {
    try {
      return JSON.parse(metadata);
    } catch (e) {
      console.warn(`Failed to parse metadata string: ${e.message}. Using as-is.`);
      return {};
    }
  }
  if (metadata && typeof metadata === 'object') {
    return metadata;
  }
  return {}; // fallback
}

async function bulkImportUsers() {
  let users;
  try {
    const rawData = fs.readFileSync(INPUT_FILE, 'utf8');
    let parsed = JSON.parse(rawData);

    // Handle possible wrappers from dashboard export
    if (!Array.isArray(parsed)) {
      if (parsed.users) parsed = parsed.users;
      else if (parsed.data) parsed = parsed.data;
      else throw new Error("Not an array and no known wrapper found");
    }

    users = parsed;
    console.log(`\nLoaded ${users.length} users from ${INPUT_FILE}`);
    console.log("Starting import...\n");

  } catch (err) {
    console.error("Failed to read/parse JSON file:", err.message);
    process.exit(1);
  }

  let success = 0;
  let skipped = 0;
  let failed = 0;

  for (const [index, user] of users.entries()) {
    const email = user.email || '(no email)';
    const progress = `${index + 1}/${users.length}`;

    try {
      const userMetadata = safeParse(user.raw_user_meta_data || user.user_metadata);
      const appMetadata = safeParse(user.raw_app_meta_data || user.app_metadata);

      const { data, error } = await supabase.auth.admin.createUser({
        id: user.id,
        email: user.email,
        password_hash: user.encrypted_password,
        email_confirm: !!user.email_confirmed_at,
        phone: user.phone || undefined,
        phone_confirm: !!user.phone_confirmed_at,
        user_metadata: userMetadata,
        app_metadata: appMetadata,
        created_at: user.created_at,
        updated_at: user.updated_at || undefined
      });

      if (error) {
        if (error.message?.includes('duplicate') || error.code === '23505') {
          console.log(`[${progress}] SKIPPED (already exists) → ${email}`);
          skipped++;
        } else {
          console.error(`[${progress}] FAILED → ${email} | ${error.message}`);
          failed++;
        }
      } else {
        console.log(`[${progress}] SUCCESS → ${email}`);
        success++;
      }

    } catch (unexpected) {
      console.error(`[${progress}] UNEXPECTED ERROR → ${email}`, unexpected.message);
      failed++;
    }

    // Rate limit safety
    if (index < users.length - 1) {
      await new Promise(r => setTimeout(r, DELAY_MS));
    }
  }

  console.log("\n" + "═".repeat(60));
  console.log("               IMPORT SUMMARY");
  console.log("═".repeat(60));
  console.log(`  Successful: ${success}`);
  console.log(`    Skipped: ${skipped} (already existed)`);
  console.log(`     Failed: ${failed}`);
  console.log("═".repeat(60));
}

bulkImportUsers().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});