# Personal Expense Tracker

A private expense tracker with a PostgreSQL database, a write-enabled web dashboard with voice-assisted entry, and a ChatGPT Custom GPT Action API.

## Live services

- Dashboard: https://personal-expense-tracker-sca7.onrender.com
- API: https://personal-expense-tracker-api-3ynb.onrender.com
- Health check: https://personal-expense-tracker-api-3ynb.onrender.com/health
- OpenAPI schema: https://personal-expense-tracker-api-3ynb.onrender.com/openapi.json
- OpenAPI source: [openapi.yaml](./openapi.yaml)

## Features

- Record expenses from natural language using a ChatGPT Action.
- Query expenses by date range and category.
- Daily, current-month, and all-time totals.
- PostgreSQL persistence from both the authenticated dashboard and the ChatGPT Action API.
- CSV export from the dashboard.

## Categories and payment methods

Categories: Food, Room Rent, Travel, Groceries, Shopping, Bills, Health, Other.

Payment methods: UPI, Cash, Card, Bank, Other.

## Configure the ChatGPT Action

1. In ChatGPT, create or edit a Custom GPT and open its Actions configuration.
2. Import the OpenAPI schema from `https://personal-expense-tracker-api-3ynb.onrender.com/openapi.json` (or paste the contents of `openapi.yaml`).
3. Set Authentication to **API Key**, location **Custom**, header name **x-api-key**, and paste the API key supplied privately to the project owner.
4. Save the Action and test `getExpenseSummary`, then `addExpense` with a small test expense you are comfortable recording.

Suggested GPT instructions:
- Understand Hindi and English expense messages.
- Extract amount, category, description, date, and payment method.
- Default date to today's date in Asia/Kolkata only when the user clearly means today or omits a date in a context where today is the natural default; otherwise ask.
- If amount or category is unclear, ask one concise clarification before calling addExpense.
- Confirm each saved expense with amount, category, date, and payment method.
- For questions about totals or history, call getExpenseSummary or listExpenses; do not estimate totals from conversation history.
- Never claim an expense was saved unless the Action returns success.

## Dashboard

Open the dashboard URL and sign in with the dashboard password configured as `APP_PASSWORD` on the API service. After login, the dashboard loads totals and transactions from PostgreSQL. Use **Voice expense entry** to speak or type a description, review the amount/category/date/payment fields, and tap **Save expense to PostgreSQL**. The dashboard sends the expense to `POST /api/expenses`; a successful save is confirmed by the API response and the dashboard refreshes the totals and transaction list. The session is stored in a secure, HTTP-only cookie. Do not paste database credentials or API keys into the dashboard.

## API

- `POST /api/expenses`: save one expense.
- `GET /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD&category=Food`: list expenses.
- `GET /api/summary`: return today, this-month, all-time, and current-month category totals.
- `GET /health`: service/database health.

All `/api/*` endpoints require the `x-api-key` header.

## Security and operations

- Keep the API key private. Rotate it in Render if it is exposed.
- The database credential that was previously pasted into chat should be rotated in Render.
- The current Render PostgreSQL instance is on the free plan and is scheduled to expire on **January 2, 2027**. Back up the database and move to a durable plan before that date to avoid losing access to stored expenses.
