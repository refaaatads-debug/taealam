Payments disabled on 2026-12-07 (owner decision: no payment gateway, AjelPay contract not agreed).

These are the last live versions of the payment edge functions as they ran on the
Hostinger server (AjelPay sandbox implementation, edited on the server on 2026-12-01 and
never committed). They are kept here for reference only and are NOT served: the active
files in supabase/functions/<name>/index.ts are stubs that return PAYMENTS_UNAVAILABLE
(create-checkout keeps the free-plan claim path). To re-enable a gateway, restore a file
from here and add the provider keys back to the functions environment.
