import { app, type HttpRequest, type InvocationContext } from '@azure/functions';
import { UserDbService } from '../user-db-service.js';
import { getInternalUserId } from '../auth.js';

app.http('me-get', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'me',
  async handler(request: HttpRequest, context: InvocationContext) {
    try {
      const id = getInternalUserId(request, context);
      if (!id) {
        return {
          status: 401,
          jsonBody: { error: 'Unauthorized' },
        };
      }

      const db = await UserDbService.getInstance();
      let user = await db.getUserById(id);
      if (user) {
        context.log(`User exists, returning ID: ${user.id}`);
      } else {
        user = await db.createUser(id);
        context.log(`Created new user with ID: ${id}`);
      }

      return {
        jsonBody: { id: user.id, createdAt: user.createdAt },
      };
    } catch (error) {
      context.error('Error in me-get handler', error);
      return {
        status: 500,
        jsonBody: { error: 'Internal Server Error' },
      };
    }
  },
});
