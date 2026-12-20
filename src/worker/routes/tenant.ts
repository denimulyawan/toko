import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { resolveTenant } from '../middleware';
import { tenantAuthRoutes } from './tenant-auth';
import {
  branchRoutes,
  customerRoutes,
  productRoutes,
  stockRoutes,
  userRoutes,
} from './tenant-master';
import {
  auditRoutes,
  receivableRoutes,
  reportRoutes,
  saleRoutes,
} from './tenant-sales';

export const tenantRoutes = new Hono<AppEnv>();

tenantRoutes.use('*', resolveTenant);
tenantRoutes.route('/auth', tenantAuthRoutes);
tenantRoutes.route('/branches', branchRoutes);
tenantRoutes.route('/users', userRoutes);
tenantRoutes.route('/products', productRoutes);
tenantRoutes.route('/customers', customerRoutes);
tenantRoutes.route('/stocks', stockRoutes);
tenantRoutes.route('/sales', saleRoutes);
tenantRoutes.route('/receivables', receivableRoutes);
tenantRoutes.route('/reports', reportRoutes);
tenantRoutes.route('/audit-logs', auditRoutes);
