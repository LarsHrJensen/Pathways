using backend.DTOs;
using Npgsql;
using repositories.interfaces;

namespace repositories;
public class MusicBrainzRepository : IMusicBrainzRepository
{
    private readonly NpgsqlDataSource _dataSource;

    public MusicBrainzRepository(NpgsqlDataSource dataSource)
    {
        _dataSource = dataSource;
    }

    public async Task<List<SearchResult>> SearchArtistAsync(string query)
    {
        var searchResults = new List<SearchResult>();

        const string sql = """
            SELECT
                a.id as internal_id,
                a.gid as mbid,
                a.name,
                t.name as artist_type,
                    CASE
                    when a.name ilike $1 THEN 1
                    when a.name ilike ('The ' || $1) THEN 1
                    when a.name ilike ($1 || '%') THEN 2
                    else 3
                END AS relevance,
                COUNT(DISTINCT rg.id) AS release_count,
                a.comment
            FROM musicbrainz.artist a
            LEFT JOIN musicbrainz.artist_type t
                ON a.type = t.id
            LEFT JOIN musicbrainz.artist_credit_name acn
                ON a.id = acn.artist
            LEFT JOIN musicbrainz.release_group rg
                ON acn.artist_credit = rg.artist_credit
            WHERE a.name ilike ('%' || $1 || '%')
            group by a.id, a.gid, a.name, t.name, a.comment
            order by relevance asc, release_count desc, a.name asc
            limit 10;

        """;

        await using var command = _dataSource.CreateCommand(sql);

        command.Parameters.Add(
            new NpgsqlParameter { Value = query }
        );

        await using var reader = await command.ExecuteReaderAsync();

        while (await reader.ReadAsync())
        {
            searchResults.Add(new SearchResult
            {
                Id = reader.GetGuid(1).ToString(),
                Name = reader.GetString(2),
                Type = reader.IsDBNull(3) ? null : reader.GetString(3),
                Comment = reader.GetString(6)
            });
        }

        return searchResults;
    }

    public async Task<List<AlbumDto>> GetAlbumsAsync (Guid artistId)
    {
        var albums = new List<AlbumDto>();

        const string sql = """
            SELECT
                rg.gid AS album_id,
                rg.name AS album_name,
                MIN(rc.date_year) AS release_year
            FROM musicbrainz.release_group rg
            JOIN musicbrainz.artist_credit_name acn
                ON rg.artist_credit = acn.artist_credit
            JOIN musicbrainz.artist a
                ON acn.artist = a.id
            JOIN musicbrainz.release r
                ON r.release_group = rg.id
            JOIN musicbrainz.release_status rs
                ON r.status = rs.id
            LEFT JOIN musicbrainz.release_country rc
                ON rc.release = r.id
            WHERE a.gid = $1
                AND rg.type = 1
                AND rs.name = 'Official'
                AND NOT EXISTS (
                    SELECT 1
                    FROM musicbrainz.release_group_secondary_type_join stj
                    WHERE stj.release_group = rg.id
                )
            GROUP BY rg.gid, rg.name
            ORDER BY release_year NULLS LAST, rg.name;
            """;

        await using var command = _dataSource.CreateCommand(sql);

        command.Parameters.Add(
            new NpgsqlParameter { Value = artistId }
        );

        await using var reader = await command.ExecuteReaderAsync();

        while (await reader.ReadAsync())
        {
            albums.Add(new AlbumDto
            {
                AlbumId = reader.GetGuid(0),
                AlbumName = reader.GetString(1),
                ReleaseYear = reader.IsDBNull(2)
                    ? null
                    : reader.GetInt32(2)
            });
        }

        return albums;
    }

    public async Task<List<ProductionDto>> GetProductionsAsync(Guid artistId)
    {
        var productions = new List<ProductionDto>();

        const string sql = """
        WITH selected_artist AS (
            SELECT id
            FROM musicbrainz.artist
            WHERE gid = $1
        ),

        productions AS (

            -- Producer relations on release group level
            SELECT ar.entity1 AS release_group
            FROM selected_artist a
            JOIN musicbrainz.l_artist_release_group ar
                ON ar.entity0 = a.id
            JOIN musicbrainz.link l
                ON l.id = ar.link
            JOIN musicbrainz.link_type lt
                ON lt.id = l.link_type
            WHERE lt.name = 'producer'

            UNION

            -- Producer relations on release level
            SELECT r.release_group
            FROM selected_artist a
            JOIN musicbrainz.l_artist_release ar
                ON ar.entity0 = a.id
            JOIN musicbrainz.release r
                ON r.id = ar.entity1
            JOIN musicbrainz.link l
                ON l.id = ar.link
            JOIN musicbrainz.link_type lt
                ON lt.id = l.link_type
            WHERE lt.name = 'producer'

            UNION

            -- Producer relations on recording level
            SELECT r.release_group
            FROM selected_artist a
            JOIN musicbrainz.l_artist_recording ar
                ON ar.entity0 = a.id
            JOIN musicbrainz.track t
                ON t.recording = ar.entity1
            JOIN musicbrainz.medium m
                ON m.id = t.medium
            JOIN musicbrainz.release r
                ON r.id = m.release
            JOIN musicbrainz.link l
                ON l.id = ar.link
            JOIN musicbrainz.link_type lt
                ON lt.id = l.link_type
            WHERE lt.name = 'producer'
        ),

        -- Combine both sources of release dates
        release_dates AS (
            SELECT release, date_year
            FROM musicbrainz.release_country

            UNION ALL

            SELECT release, date_year
            FROM musicbrainz.release_unknown_country
        )

        SELECT
            rg.gid AS album_id,
            rg.name AS album_name,
            ac.name AS artist_name,
            MIN(rd.date_year) AS release_year
        FROM productions p
        JOIN musicbrainz.release_group rg
            ON rg.id = p.release_group
        JOIN musicbrainz.artist_credit ac
            ON ac.id = rg.artist_credit
        JOIN musicbrainz.release r
            ON r.release_group = rg.id
        JOIN musicbrainz.release_status rs
            ON rs.id = r.status
        LEFT JOIN release_dates rd
            ON rd.release = r.id

        -- Include albums and EPs
        WHERE rg.type IN (1, 3)

            -- Include official releases only
            AND rs.name = 'Official'

            -- Exclude secondary release group types
            AND NOT EXISTS (
                SELECT 1
                FROM musicbrainz.release_group_secondary_type_join st
                WHERE st.release_group = rg.id
            )

            -- Exclude the producer's own solo releases
            AND NOT EXISTS (
                SELECT 1
                FROM musicbrainz.artist_credit_name acn
                JOIN selected_artist a
                    ON a.id = acn.artist
                WHERE acn.artist_credit = rg.artist_credit
                    AND ac.artist_count = 1
            )

        GROUP BY rg.gid, rg.name, ac.name
        ORDER BY release_year NULLS LAST, rg.name;
        """;

        await using var command = _dataSource.CreateCommand(sql);

        command.Parameters.Add(
            new NpgsqlParameter { Value = artistId }
        );

        await using var reader = await command.ExecuteReaderAsync();

        while (await reader.ReadAsync())
        {
            productions.Add(new ProductionDto(
                reader.GetGuid(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.IsDBNull(3)
                    ? null
                    : reader.GetInt32(3)
            ));
        }

        return productions;
    }

    public async Task<List<ProducerDto>> GetAlbumProducersAsync(Guid albumMbid)
    {
        const string sql = """
        SELECT
            a.gid AS producer_mbid,
            a.name AS producer_name
        FROM musicbrainz.release_group rg
        JOIN musicbrainz.release r
            ON r.release_group = rg.id
        JOIN musicbrainz.l_artist_release lar
            ON lar.entity1 = r.id
        JOIN musicbrainz.link l
            ON lar.link = l.id
        JOIN musicbrainz.artist a
            ON lar.entity0 = a.id
        WHERE rg.gid = $1
            AND l.link_type = 30

        UNION

        SELECT
            a.gid AS producer_mbid,
            a.name AS producer_name
        FROM musicbrainz.release_group rg
        JOIN musicbrainz.release r
            ON r.release_group = rg.id
        JOIN musicbrainz.medium m
            ON m.release = r.id
        JOIN musicbrainz.track t
            ON t.medium = m.id
        JOIN musicbrainz.recording rec
            ON t.recording = rec.id
        JOIN musicbrainz.l_artist_recording lar
            ON lar.entity1 = rec.id
        JOIN musicbrainz.link l
            ON lar.link = l.id
        JOIN musicbrainz.artist a
            ON lar.entity0 = a.id
        WHERE rg.gid = $1
            AND l.link_type = 141

        ORDER BY producer_name;
        """;

        var producers = new List<ProducerDto>();

        await using var command = _dataSource.CreateCommand(sql);
        command.Parameters.AddWithValue(albumMbid);

        await using var reader = await command.ExecuteReaderAsync();

        while (await reader.ReadAsync())
        {
            producers.Add(new ProducerDto(
                reader.GetGuid(0),
                reader.GetString(1)
            ));
        }

        return producers;
    }
}