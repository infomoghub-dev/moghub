// The only file you need to edit to run your own MogHub.
window.MOGHUB = {
  // CHANGE THIS to the address that "wrangler deploy" prints
  apiUrl: 'https://moghub-api.mogworker.workers.dev',

  // Shown on the Privacy & rules screen so people can reach you (use an address made for the site)
  contact: 'info.moghub@gmail.com',

  // The site stays locked until this moment. Keep it the same as LAUNCH_AT in worker/wrangler.toml.
  launchAt: '2026-12-16T16:00:00+02:00',

  // Shown on the countdown screen for questions
  tiktok: 'https://www.tiktok.com/@royalmog6',

  // Big banner on the homepage. Leave as null for the standard welcome banner.
  // Example: {title: 'Winter Mog-Off', text: 'Who is first when the clock runs out?', ends: '2027-01-31T20:00:00+01:00'}
  event: null
};
