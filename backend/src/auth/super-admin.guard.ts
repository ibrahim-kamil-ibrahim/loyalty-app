import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { USER_ROLE } from '../auth/role.decorator.js';

@Injectable()
export class SUPER_ADMIN_GUARD implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(
    context: ExecutionContext,
  ): boolean | Promise<boolean> | Observable<boolean> {
    const role = this.reflector.getAllAndOverride<string>(USER_ROLE, [
      context.getHandler(),
      context.getClass(),
    ]);
    // Deny by default: if no role metadata, access is forbidden
    if (!role) return false;

    return role === 'SUPER_ADMIN';
  }
}