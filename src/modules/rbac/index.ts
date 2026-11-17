export { RbacModule } from './rbac.module.js';
export { PermissionsService } from './services/permissions.service.js';
export {
  EMPLOYEE_ID_MAX_LENGTH,
  EMPLOYEE_ID_PATTERN,
  resolveEmployeeId,
} from './domain/employee-id.js';
export { RbacJobsModule } from './rbac-jobs.module.js';
export { TheaterScopeService } from './services/theater-scope.service.js';
export { canAccessTheater, type TheaterScope } from './domain/theater-scope.js';
