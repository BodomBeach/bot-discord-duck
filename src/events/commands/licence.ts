import { SlashCommandBuilder, ChatInputCommandInteraction, GuildMember } from 'discord.js';
import axios from 'axios';
import sqlite3 from 'sqlite3';
import { getParisDate } from '../../utils/parisDate.js';
import { licenceRoleName, normalizeLicence, yearsToGrant } from '../../utils/licenceRoles.js';

// Creates an Object in JSON with the data required by Discord's API to create a SlashCommand
export const create = () => {
  const command = new SlashCommandBuilder()
    .setName('licence')
    .setDescription('Active ta licence FFVL pour obtenir l\'accès complet au Discord')
    .addStringOption(option =>
      option.setName('numero_licence')
        .setDescription('Ton numéro de licence FFVL (https://intranet.ffvl.fr)')
        .setRequired(true));
  return command.toJSON();
};

export const invoke = async (interaction: ChatInputCommandInteraction) => {
  await interaction.deferReply({ ephemeral: true });

  const username = interaction.user.username;
  const licenseNumber = normalizeLicence(interaction.options.getString('numero_licence'));
  const { year } = getParisDate();
  const structureId = process.env.STRUCTURE_ID;
  const currentRole = interaction.guild?.roles.cache.find(role => role.name === licenceRoleName(year));
  const nextRole = interaction.guild?.roles.cache.find(role => role.name === licenceRoleName(year + 1));

  console.log(`${interaction.user.displayName} (${username}) used /licence ${licenseNumber}`);

  if (!currentRole) {
    await interaction.editReply(`Le rôle ${licenceRoleName(year)} n'existe pas.`);
    return;
  }

  const member = interaction.member as GuildMember;

  // Nothing to gain: answer without querying the database or FFVL
  if (member.roles.cache.has(currentRole.id) && (!nextRole || member.roles.cache.has(nextRole.id))) {
    await interaction.editReply(`Tu as déjà le rôle **${currentRole}** :wink:`);
    return;
  }

  const db = new sqlite3.Database('db/db.sqlite');
  try {
    // Licence number already used by someone else, this year or next
    const licenseTaken = await asyncGet(db,
      'SELECT * FROM licenses WHERE UPPER(license_number) = ? AND year IN (?, ?) AND username != ?',
      [licenseNumber, year, year + 1, username]);
    if (licenseTaken) {
      await interaction.editReply(`La licence **${licenseNumber}** est déjà associée à un autre utilisateur pour l'année ${licenseTaken.year}. En cas de problème, tu peux contacter un admin.`);
      return;
    }

    // Discord account already linked to another licence this year (the same licence may continue, to add next year)
    const alreadyActivated = await asyncGet(db, 'SELECT * FROM licenses WHERE username = ? AND year = ?', [username, year]);
    if (alreadyActivated && normalizeLicence(alreadyActivated.license_number) !== licenseNumber) {
      await interaction.editReply(`Ton compte Discord est déjà associé à la licence **${alreadyActivated.license_number}**. En cas de problème, tu peux contacter un admin (ceux qui ont un pseudo couleur rouge).`);
      return;
    }

    let ffvlAnswer: number;
    try {
      const response = await axios.get(`https://data.ffvl.fr/php/verif_lic_adh.php?num=${encodeURIComponent(licenseNumber)}&stru=${structureId}`, { timeout: 10_000 });
      ffvlAnswer = Number(response.data);
    } catch (err) {
      console.error(`FFVL check failed for ${username}:`, err.message);
      await interaction.editReply('La vérification auprès de la FFVL est indisponible pour le moment, réessaie plus tard.');
      return;
    }
    console.log(`FFVL answer for ${licenseNumber}: ${ffvlAnswer}`);

    // FFVL API responses (observed, no official doc) :
    // Response = -1 : bad request (malformed licence number, e.g. missing final letter, or missing structure id)
    // Response = 0 : user does not have a valid license
    // Response = 1 : user does have a valid licence for year N OR N+1 (API does not say which one)
    // Response = 2 : user has a valid licence for year N AND N+1 (early renewal, confirmed Dec 2026: 1 -> 2 after renewing for 2027)
    // Overlap : during the renewal period, the licence years overlap, so 1 can mean "next year only" and still grant the current year role
    const years = yearsToGrant(ffvlAnswer, year, !!nextRole);
    if (years.length === 0) {
      console.log(`License not found ${username}`);
      await interaction.editReply({ content: failureMessage(year) });
      return;
    }

    const addedRoles: string[] = [];
    for (const grantedYear of years) {
      const role = grantedYear === year ? currentRole : nextRole;
      if (!member.roles.cache.has(role.id)) {
        await member.roles.add(role);
        addedRoles.push(role.name);
      }
      await asyncRun(db, 'INSERT OR IGNORE INTO licenses(username, license_number, year) VALUES(?, ?, ?)', [username, licenseNumber, grantedYear]);
    }

    if (addedRoles.length > 0) {
      console.log(`License activated for ${username}: ${addedRoles.join(', ')}`);
      await interaction.editReply({ content: successMessage(interaction, addedRoles) });
    } else if (ffvlAnswer === 1 && nextRole) {
      await interaction.editReply(`Tu as déjà le rôle **${currentRole}**. Si tu viens de renouveler pour ${year + 1}, la FFVL ne l'indique pas encore : réessaie dans quelques jours.`);
    } else {
      await interaction.editReply(`Tu as déjà le rôle **${currentRole}** :wink:`);
    }
  } catch (err) {
    console.error(`/licence failed for ${username}:`, err);
    await interaction.editReply('Une erreur est survenue, réessaie plus tard ou contacte un admin.').catch(() => {});
  } finally {
    db.close();
  }
};

const successMessage = (interaction: ChatInputCommandInteraction, roleNames: string[]) => {
  const guideChannel = interaction.guild?.channels.cache.find(channel => channel.name === process.env.CHANNEL_GUIDE_DISCORD);
  const guideRef = guideChannel ? `<#${guideChannel.id}>` : '#📋guide-discord';
  const roles = roleNames.map(name => `**${name}**`).join(' et ');
  return `
:white_check_mark: Bien joué, ton numéro de licence a bien été activé :partying_face:
Tu as désormais ${roleNames.length > 1 ? 'les rôles' : 'le rôle'} ${roles} et tu as accès à tous les salons :duck:
Pour t'aider à t'y retrouver dans le discord, on te recommande de lire ce petit guide ${guideRef}
  `;
};

const failureMessage = (year: number) => {
  return `
Une erreur est survenue avec ce numéro de licence :thinking:
Soit ce numéro de licence n'existe pas à la FFVL
Soit le numéro existe mais la cotisation au Duck n'a pas été enregistrée pour l'année ${year}
En cas de problème, tu peux contacter un admin.
  `;
};

interface LicenseRow {
  id: number;
  username: string;
  license_number: string;
  year: number;
  created_at: string;
}

const asyncGet = (db: sqlite3.Database, sql: string, params: any[]): Promise<LicenseRow | undefined> => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
      } else {
        resolve(row as LicenseRow | undefined);
      }
    });
  });
};

const asyncRun = (db: sqlite3.Database, sql: string, params: any[]): Promise<void> => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
};
