/* eslint-disable no-undef */
// Test suite for client import functionality
import { test, expect } from 'vitest';
import { clientImportHandler } from '@/apps/marketing/app/api/tax/office/client-import/route';
import { NextRequest } from 'next/server';

// Mock the database and other dependencies
const mockDb = {
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      }),
    }),
    insert: () => ({
      select: () => ({ single: () => Promise.resolve({ data: {}, error: null }) }),
    }),
  }),
};

const mockUser = { id: 'user-123', email: 'user@example.com' };
const mockOfficeIds = ['office-123'];
const mockOwnedIds = ['office-123'];

// Mock the expertAccess function to return our mock data
vi.mock('@/lib/tax-software/server/expert-access', () => ({
  expertAccess: () => Promise.resolve({
    db: mockDb,
    user: mockUser,
    officeIds: mockOfficeIds,
    ownedIds: mockOwnedIds,
  }),
}));

test('client import handles valid CSV input correctly', async () => {
  const csvContent = `
"firstName","lastName","email","phone"
"John","Doe","john.doe@example.com","123-456-7890"
"Jane","Smith","jane.smith@example.com","098-765-4321"
"John","Doe","john.doe@example.com","123-456-7890" // duplicate
`;

  const request = new NextRequest('http://localhost:3000', {
    method: 'POST',
    body: csvContent,
    headers: {
      'content-type': 'text/csv',
    },
  });

  const response = await clientImportHandler(request);
  const result = await response.json();

  expect(result).toHaveProperty('importedCount', 2); // Should import 2 unique clients
  expect(result).toHaveProperty('skippedCount', 1); // Should skip 1 duplicate
  expect(result).toHaveProperty('details');
});

// Add more tests for edge cases like empty input, invalid format, etc.
