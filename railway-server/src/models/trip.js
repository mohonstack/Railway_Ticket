/**
 * One scheduled run of a route on a date — the inventory anchor
 * (docs/DATABASE.md §3.7). `stops` is a denormalized snapshot taken at
 * trip creation so later route edits never rewrite trip history.
 */
export const tripModel = {
  name: 'trips',
  indexes: [
    // ★ Search workhorse: candidate trips by date + station containment
    //   (docs/DATABASE.md §4). Stop-order verification happens in the service.
    { key: { serviceDate: 1, 'stops.stationCode': 1 } },
    // One trip per route + date + train.
    { key: { routeId: 1, serviceDate: 1, trainId: 1 }, options: { unique: true } },
    // Train schedule / conflict views.
    { key: { trainId: 1, serviceDate: 1 } },
  ],
};

export const TRIP_STATUSES = ['SCHEDULED', 'CANCELLED', 'COMPLETED'];
