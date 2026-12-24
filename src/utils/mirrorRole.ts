import { ChannelType, Guild, GuildChannel, OverwriteType, Role, Routes } from 'discord.js';

export type OverwriteBits = { allow: bigint; deny: bigint };

export interface MirrorSummary {
  roleCreated: boolean;
  roleUpdated: boolean;
  overwritesSet: number;
  overwritesDeleted: number;
  failures: number;
}

/**
 * What to do with the target role's overwrite on one channel so that it equals the source role's.
 */
export function overwriteAction(source: OverwriteBits | undefined, target: OverwriteBits | undefined): 'skip' | 'set' | 'delete' {
  if (!source) return target ? 'delete' : 'skip';
  if (target && target.allow === source.allow && target.deny === source.deny) return 'skip';
  return 'set';
}

/**
 * Raw API body for a role overwrite. Raw bitfields, not flag names: discord.js drops permission bits it doesn't know yet.
 */
export function overwriteBody(roleId: string, bits: OverwriteBits) {
  return { id: roleId, type: OverwriteType.Role, allow: bits.allow.toString(), deny: bits.deny.toString() };
}

const overwriteBits = (channel: GuildChannel, roleId: string): OverwriteBits | undefined => {
  const overwrite = channel.permissionOverwrites.cache.get(roleId);
  return overwrite && { allow: overwrite.allow.bitfield, deny: overwrite.deny.bitfield };
};

/**
 * Make the role named `targetName` an exact copy of `source`, placed just above it: role settings, plus
 * permission overwrites on every category and channel. Safe to run again: anything already equal is skipped.
 * Categories are done first, because Discord copies a category's overwrites to its synced channels.
 */
export async function mirrorRole(guild: Guild, source: Role, targetName: string): Promise<{ role: Role; summary: MirrorSummary }> {
  const reason = `Licence role rollover: copy of ${source.name}`;
  const summary: MirrorSummary = { roleCreated: false, roleUpdated: false, overwritesSet: 0, overwritesDeleted: 0, failures: 0 };
  const settings = { color: source.color, permissions: source.permissions, hoist: source.hoist, mentionable: source.mentionable };

  await guild.roles.fetch();
  let role = guild.roles.cache.find(r => r.name === targetName);

  if (!role) {
    role = await guild.roles.create({ name: targetName, ...settings, reason });
    summary.roleCreated = true;
  }

  // Settings and position are fixed separately from channel access: if they fail, still copy the overwrites below
  try {
    if (role.color !== source.color || role.permissions.bitfield !== source.permissions.bitfield
      || role.hoist !== source.hoist || role.mentionable !== source.mentionable) {
      await role.edit({ ...settings, reason });
      summary.roleUpdated = true;
    }
    if (role.position <= source.position) {
      // setPosition removes the role from the list before inserting it, so the source's own index lands right above it
      await role.setPosition(source.position, { reason });
      if (!summary.roleCreated) summary.roleUpdated = true;
    }
  } catch (err) {
    summary.failures++;
    console.error(`[mirrorRole] ${targetName} settings or position:`, err.message);
  }

  const syncOverwrite = async (channel: GuildChannel) => {
    const sourceBits = overwriteBits(channel, source.id);
    const action = overwriteAction(sourceBits, overwriteBits(channel, role.id));
    if (action === 'skip') return;
    try {
      if (action === 'set') {
        await guild.client.rest.put(Routes.channelPermission(channel.id, role.id), { body: overwriteBody(role.id, sourceBits), reason });
        summary.overwritesSet++;
      } else {
        await channel.permissionOverwrites.delete(role, reason);
        summary.overwritesDeleted++;
      }
    } catch (err) {
      summary.failures++;
      console.error(`[mirrorRole] ${channel.name}:`, err.message);
    }
  };

  await guild.channels.fetch();
  for (const channel of guild.channels.cache.values()) {
    if (channel.type === ChannelType.GuildCategory) await syncOverwrite(channel);
  }

  // Fetch again: synced channels have just received their category's new overwrites
  await guild.channels.fetch();
  for (const channel of guild.channels.cache.values()) {
    if (channel.type !== ChannelType.GuildCategory && 'permissionOverwrites' in channel) await syncOverwrite(channel as GuildChannel);
  }

  return { role, summary };
}
