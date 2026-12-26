import type { Application } from 'express';
import type { AdminContext } from '../context';
import { createActivityRouteContext } from './context';
import { mountActivityOverviewRoutes } from './overview-routes';
import { mountTravelActivityRoutes } from './travel-routes';
import { mountPetTravelRoutes } from './pet-travel-routes';
import { mountWinterWishActivityRoutes } from './winter-wish-routes';

function mountActivityCenterRoutes(app: Application, ctx: AdminContext): void {
    const routes = createActivityRouteContext(app, ctx);
    mountActivityOverviewRoutes(routes);
    mountTravelActivityRoutes(routes);
    mountPetTravelRoutes(routes);
    mountWinterWishActivityRoutes(routes);
}

module.exports = { mountActivityCenterRoutes };
