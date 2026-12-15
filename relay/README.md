# Optional self-hosted relay

The relay source is included. Production deployment files, host credentials,
account databases and HTTPS keys are not part of this repository.

With Node.js 22, prepare the phone assets and run the relay regression suite:

```sh
node relay/build-phone-shell.mjs
node --test relay/linger-relay.test.mjs
```

Run the relay with a freshly generated private `RELAY_SECRET` supplied via the
process environment and a dedicated data directory. Bind to loopback behind
your HTTPS reverse proxy. Do not commit the environment file or account data.
