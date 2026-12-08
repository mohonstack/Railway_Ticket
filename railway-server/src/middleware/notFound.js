/**
 * 404 handler — registered after all routes, so anything unmatched lands here.
 * Always answers JSON so API clients never receive an HTML error page.
 */
export function notFound(req, res) {
  res.status(404).json({
    error: `Cannot ${req.method} ${req.originalUrl}`,
  });
}
