// Runs once when each server worker starts (Next.js instrumentation).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // A CJ product import that was running when the site restarted carries on by itself (lib/cj-import.js).
    const { watchImport } = await import('@/lib/cj-import');
    watchImport();
  }
}
