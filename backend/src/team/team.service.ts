import { Injectable } from '@nestjs/common';
import {
  InjectRepository
} from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { TeamEntity } from './entitys/team.entity'
import { TeamMemberEntity } from './entitys/team-member.entity';

@Injectable()
export class TeamService {
  constructor(
    @InjectRepository(TeamEntity)
    private readonly teamRepo: Repository<TeamEntity>,
    @InjectRepository(TeamMemberEntity)
    private readonly memberRepo: Repository<TeamMemberEntity>,
  ) {
  }

  async listAccessibleTeamIds(userId: string):Promise<string[]> {
    const [memberRows, led] = await Promise.all([
      this.memberRepo
        .createQueryBuilder('m')
        .select('m.team_id', 'teamId')
        .where('m.user_id = :userId', { userId })
        .getRawMany<{ teamId: string }>(),
      this.teamRepo.find({
        where: { leaderId: userId, deleted: false },
        select: ['id']
      })
    ]);
    const ids = [
      ...new Set([
        ...memberRows.map(row => row.teamId),
        ...led.map(row => row.id)
      ])
    ];
    if (!ids.length) return [];
    // member 查不出 deleted  再查 team
    const teams = await this.teamRepo.find({
      where: { id: In(ids), deleted: false},
      select: ['id', 'teamName']
    })

    return teams.map(row => row.id)
  }
}
