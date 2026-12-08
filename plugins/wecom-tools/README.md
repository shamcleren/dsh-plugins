# @shamcleren/dsh-wecom-tools

Independent WeCom office-tool capability for DeepSeek Harness. It contributes the upstream `wecom-unified` Skill without installing or configuring the WeCom AI Bot message channel.

## Coexistence with `@shamcleren/dsh-im`

`@shamcleren/dsh-wecom-tools` and `@shamcleren/dsh-im` are fully independent and can be installed alone or side by side in the same DSH profile without conflict:

- **`@shamcleren/dsh-wecom-tools`** mounts only the bundled `wecom-unified` Skill (WeCom docs, smartsheets, calendar, meetings, email, Drive, and CLI-based employee/bot messaging) authenticated through `wecom-cli auth init --noninteractive`.
- **`@shamcleren/dsh-im`** runs the persistent IM message channels (WeCom AI Bot / WeChat) with its own Bot ID and Secret.

## Messaging

- Ask the Skill to send a plain-text message as the authorized employee to a coworker or a named group. This uses the employee messaging permission in the authorized WeCom organization. A named group is resolved through the WeCom chat lookup API.
- To send as the intelligent bot, explicitly request that identity and give the recipient. The bot can send Markdown, images, files, AMR voice and video to the authorized user or a recently active conversation returned by WeCom.
- Ask the Skill to read a named group's messages in a time range within the last 7 days. The Skill can extract text and summarize the discussion. Access depends on the organization's chat history permission and the authorized user's visibility.

## Authentication boundary

The bundled Skill uses the authorization from `wecom-cli auth init --noninteractive`. The WeCom channel in `@shamcleren/dsh-im` uses its own Bot ID and Secret.

Every DSH user invoking the Skill shares the authorization stored for the operating-system account running the Host. Restrict access and retain DSH approval gates before enabling this capability for a multi-user deployment.

## Install

### Zero-friction install with `dhp`

Exit DSH and run:

```sh
dhp plugin install wecom-tools
dhp restart
```

To update later, run `dhp plugin install wecom-tools` or `dhp update`; to remove it, run `dhp plugin remove wecom-tools`. For local source development, use `dhp plugin install wecom-tools --source`. See the [plugin management guide](../../docs/plugin-management.md) for details.

### Install via npm or the official DSH CLI

You can also install `@shamcleren/dsh-wecom-tools` directly into a DSH profile using the official DSH plugin CLI (from npm or a release tarball), then restart the Host:

```sh
dsh plugin --profile web install @shamcleren/dsh-wecom-tools
```

### External CLI prerequisite

Restart the Host, then invoke `wecom-unified` through conversation. The Skill requires `@wecom/cli` 1.3.4 or newer (`wecom-cli` in `PATH`, `~/.npm-global/bin`, `/opt/homebrew/bin`, or `/usr/local/bin`) and guides first-use authorization. The CLI is installed separately; installing or updating this plugin does not install or upgrade it. Installation and upgrade instructions pin `@wecom/cli@1.3.4`, check the actual command path against the npm global prefix, and retain one verified CLI path throughout each workflow. A CLI-only upgrade does not require a Host restart.

## Upstream snapshot

The bundled Skill is based on [`wecomTeam/wecom-unified`](https://github.com/wecomTeam/wecom-unified) commit `c2947ae194703c06cbfe06444a263d1da094ea78`. See [third-party notices](THIRD_PARTY_NOTICES.md) for the local changes. Upstream content remains MIT-licensed, and its license and attribution are included in this package.
