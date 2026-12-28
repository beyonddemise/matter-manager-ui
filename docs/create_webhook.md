# Creating the Stripe webhook endpoint

How to create the Stripe webhook endpoint that keeps a Matter Manager account's plan in step with
Stripe. The backend's README ("Billing") is the authority on what the API does with each event.
This page is the Dashboard procedure.

| Environment | Endpoint URL                                            | Secret goes in                                    |
| ----------- | ------------------------------------------------------- | ------------------------------------------------- |
| Production  | `https://api.matter-manager.io/billing/webhook`         | `/opt/matter-manager-backend/config.env`          |
| Staging     | `https://api-staging.matter-manager.io/billing/webhook` | `/opt/matter-manager-backend-staging/staging.env` |

During the beta, production uses the Stripe **sandbox** (test-mode key). Give staging a sandbox of its
own (#534). If both endpoints sit in one sandbox, every test purchase reaches both environments.

## Before you start

- In the Dashboard's account picker, choose the sandbox that matches the environment's
  `STRIPE_SECRET_KEY`. The API answers an event signed in the other mode with 204, logs an error
  and ignores it (#197).
- Under **Workbench → Webhooks**, look for an endpoint with the same URL that is left over from
  earlier. `scripts/stripe-golive-check.sh` (backend) expects exactly one enabled endpoint per
  URL, so never leave two.
  - **To reuse it:** don't create another one. Open it and check three things, then continue at
    [Hand the signing secret to the API](#hand-the-signing-secret-to-the-api):
    1. It is **enabled**. A disabled endpoint receives no events, so no plan would sync.
    2. Its events match step 4 below. Add or remove events where they differ.
    3. Its API version matches step 3 below. If it differs and a running API uses the endpoint,
       don't edit the version: follow
       [When the backend pins a new Stripe API version](#when-the-backend-pins-a-new-stripe-api-version),
       creating the new endpoint with the events from step 4. If no API uses it yet, edit the
       version in place.
  - **Otherwise:** delete it, then create a new one as below.

## Create the endpoint

1. Go to **Workbench → Webhooks → Create an event destination**. Some accounts call the button
   "Add destination".
2. Choose events from **Your account**, not "Connected accounts".
3. Set the **API version** to the one the backend pins in
   `src/main/resources/stripe-api-version.txt`, at present `2026-12-16.endive`. Payloads use the
   endpoint's version, not the pinned one, and the go-live check warns when the two differ.
4. Select exactly these 17 events. The backend handles the set in `BillingService.HANDLED`: the
   go-live check fails when one is missing and warns about extras or `*`.
   - `checkout.session.completed`
   - `customer.deleted`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `customer.subscription.paused`
   - `customer.subscription.resumed`
   - `subscription_schedule.created`
   - `subscription_schedule.updated`
   - `subscription_schedule.released`
   - `subscription_schedule.canceled`
   - `subscription_schedule.completed`
   - `subscription_schedule.aborted`
   - `invoice.payment_action_required`
   - `charge.dispute.created`
   - `charge.refunded`
   - `radar.early_fraud_warning.created`
5. Destination type: **Webhook endpoint**. Enter the environment's URL from the table above.
6. Name it after the environment, for example "Matter Manager production", and create it.

## Hand the signing secret to the API

1. On the new endpoint, reveal the **Signing secret** (`whsec_…`).
2. On the droplet, set `STRIPE_WEBHOOK_SECRET=whsec_…` in the environment's env file from the
   table, replacing any old value. Don't paste the secret into chats, issues or tickets.
3. Restart the API with the environment's `refresh.sh`. The API reads the secret only at startup.
   It refuses to start when only part of the Stripe settings is present: key, webhook secret, at
   least one price, and `STRIPE_RETURN_URL` or `APP_ORIGIN`.

## Check it

1. Buy a plan in the app with the test card `4242 4242 4242 4242`, any future expiry and any CVC.
2. Under the endpoint's **Event deliveries**, every event should show **204**. A 204 alone
   doesn't prove the event was handled: an event of the other Stripe mode is answered 204 too.
3. The API logs one line per delivery, for example
   `billing: webhook event evt_… (customer.subscription.updated) answered 204 in 312 ms`.
   There must be no ERROR line for the same event id, in particular none saying
   `billing: event evt_… (…) is a test-mode event, but STRIPE_SECRET_KEY is a live-mode key`
   (or the reverse). That one means the endpoint and the key are in different modes.
   A delivery slower than `STRIPE_WEBHOOK_SLOW_THRESHOLD` (default `5s`) logs a WARN starting with
   `billing-slow-webhook:`.
4. The account that bought the plan shows it, in the app's account view and in the admin console.
   That proves the events were handled, not just received.

A **400** delivery usually means `STRIPE_WEBHOOK_SECRET` doesn't belong to this endpoint. Copy the
secret again and restart the API.

## When the backend pins a new Stripe API version

Don't edit the version of the endpoint in use: create a new one. The backend checks one signing
secret, so the switch has to happen in an order that loses no event. In short:

1. Create a second endpoint, **enabled**, on the new version with the same events. Until step 3
   its deliveries fail with 400 and Stripe retries them.
2. Wait until the old endpoint's Event deliveries show nothing failing or awaiting a retry.
3. Deploy the new endpoint's signing secret as `STRIPE_WEBHOOK_SECRET`.
4. Once the new endpoint shows no failed delivery, disable the old one.

The backend README ("Billing", #203) has the full procedure, including resending a stuck event with
`stripe events resend`.
