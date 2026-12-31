# If the Cloudflare button does not work

This replaces step 2 of [the setup](setup.md), with a few more presses. The other steps stay the same.

1. **[Copy the program on GitHub](https://github.com/brandonmead/2mem/fork)**. Press **Create fork**. This copy is public,
   because it holds only the program. Never put documents in it.
2. Open [Cloudflare](https://dash.cloudflare.com), choose **Continue with GitHub**, and open **Workers & Pages**.
   Already signed in? First make sure it is your own account and the one you want to use.
   [Your profile](https://dash.cloudflare.com/profile) shows its email address.
3. Press **Create application**, choose **GitHub**, and pick your copy, named `2mem`.
4. Fill in these three and leave the rest. Press **Save and Deploy**.

   | Field | What to enter |
   |---|---|
   | Root directory | `service` |
   | Build command | `npx cf build` |
   | Deploy command | `npx cf deploy --prebuilt` |

5. When it is finished, press the address that ends in `workers.dev`, and go on with
   [step 3](setup.md#3-connect-your-documents).

To update later, open your copy on GitHub and press **Sync fork**. Do not add the update button that other pages mention: it
would break this copy.
