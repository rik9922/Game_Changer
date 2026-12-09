import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router.js';
import { StudioProvider, studioQueryClient } from './studio/StudioContext.js';

export function App() {
  return (
    <QueryClientProvider client={studioQueryClient}>
      <StudioProvider>
        <RouterProvider router={router} />
      </StudioProvider>
    </QueryClientProvider>
  );
}
